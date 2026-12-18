import { useState, useEffect, useRef, useCallback } from 'react';
import {
  Modal, View, Text, TextInput, TouchableOpacity, StyleSheet, AppState, KeyboardAvoidingView, Platform, Alert,
} from 'react-native';
import { useSegments } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Polyline, Circle } from 'react-native-svg';
import { colors, spacing, radius, font } from '../constants/theme';
import { useUnit } from '../context/UnitContext';
import { useAuth } from '../context/AuthContext';
import {
  getDb, logBodyWeight, deleteBodyWeight, getBodyWeights, weighInDue, weighInWeekStart, nextWeighInReminder,
} from '../utils/database';
import { scheduleWeighInReminder, ensureNotificationPermission } from '../utils/notifications';

// Tiny event hub so every body-weight view refreshes after a weigh-in is saved anywhere.
const listeners = new Set();
export function onBodyWeightChange(cb) { listeners.add(cb); return () => listeners.delete(cb); }
function emitChange() { for (const cb of listeners) { try { cb(); } catch {} } }

// Keeps the Sunday 9:00 reminder notification pointed at the next weigh-in that is still needed.
export async function refreshWeighInReminder() {
  const due = await weighInDue();
  await scheduleWeighInReminder(nextWeighInReminder(!due));
  return due;
}

function prettyDate(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

export function WeighInModal({ visible, onClose, onSaved, prompt = false }) {
  const { unit, fmtW, parseKg } = useUnit();
  const [value, setValue] = useState('');
  const [last, setLast] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setValue('');
    getBodyWeights(1).then(r => setLast(r[0] || null)).catch(() => {});
  }, [visible]);

  async function save() {
    const kg = parseKg(value);
    if (!kg || kg < 20 || kg > 400) { Alert.alert('Check the number', `Enter your body weight in ${unit}.`); return; }
    setSaving(true);
    try {
      await logBodyWeight(kg);
      emitChange();
      onSaved && onSaved();
      onClose();
      await ensureNotificationPermission();
      refreshWeighInReminder().catch(() => {});
    } catch (e) {
      Alert.alert('Could not save', e.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView style={s.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={s.box}>
          <View style={s.iconWrap}><Ionicons name="scale-outline" size={26} color={colors.accent} /></View>
          <Text style={s.title}>{prompt ? 'Sunday weigh-in' : 'Log body weight'}</Text>
          <Text style={s.sub}>
            {prompt
              ? `Time for your weekly weigh-in (week starting ${prettyDate(weighInWeekStart())}). Step on the scale and enter your weight.`
              : 'Saved for today. One entry per day: saving again today replaces it.'}
          </Text>
          <View style={s.inputRow}>
            <TextInput
              style={s.input}
              value={value}
              onChangeText={setValue}
              keyboardType="decimal-pad"
              placeholder={last ? fmtW(last.weight, true) : '0.0'}
              placeholderTextColor={colors.textMuted}
              autoFocus
              maxLength={6}
              onSubmitEditing={save}
            />
            <Text style={s.unit}>{unit}</Text>
          </View>
          {last ? <Text style={s.last}>Last: {fmtW(last.weight)} on {prettyDate(last.date)}</Text> : null}
          <View style={s.btnRow}>
            <TouchableOpacity style={s.later} onPress={onClose}><Text style={s.laterText}>{prompt ? 'Later' : 'Cancel'}</Text></TouchableOpacity>
            <TouchableOpacity style={[s.save, saving && { opacity: 0.6 }]} onPress={save} disabled={saving}>
              <Text style={s.saveText}>Save</Text>
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const AWAY_MS = 5 * 60 * 1000;

// Mounted once at the root. From Sunday onwards, every time the app is opened (cold start, or back after 5+ minutes
// away) it asks for this week's weight until one is logged. Never pops up over a running workout or the login screen.
export function WeighInWatcher() {
  const { user, guest, ready } = useAuth();
  const segments = useSegments();
  const [show, setShow] = useState(false);
  const shownThisOpen = useRef(false);
  const leftAt = useRef(0);
  const blockedRef = useRef(true);
  const blocked = !ready || (!user && !guest) || segments[0] === 'auth' || segments[0] === 'active-workout';
  blockedRef.current = blocked;

  const check = useCallback(async () => {
    if (blockedRef.current || shownThisOpen.current) return;
    try {
      await getDb();
      const due = await refreshWeighInReminder();
      if (due && !blockedRef.current) { shownThisOpen.current = true; setShow(true); }
    } catch {}
  }, []);

  useEffect(() => { if (!blocked) check(); }, [blocked, check]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state === 'background') leftAt.current = Date.now();
      if (state === 'active' && leftAt.current && Date.now() - leftAt.current >= AWAY_MS) {
        shownThisOpen.current = false;
        check();
      }
    });
    return () => sub.remove();
  }, [check]);

  return <WeighInModal visible={show} prompt onClose={() => setShow(false)} />;
}

// Body weight card (Progress tab): latest, change, trend line, recent entries.
export function BodyWeightCard() {
  const { fmtW, toDisp } = useUnit();
  const [rows, setRows] = useState([]);
  const [open, setOpen] = useState(false);
  const [due, setDue] = useState(false);

  const load = useCallback(() => {
    getBodyWeights(26).then(setRows).catch(() => {});
    weighInDue().then(setDue).catch(() => {});
  }, []);
  useEffect(() => { load(); return onBodyWeightChange(load); }, [load]);

  function confirmDelete(r) {
    Alert.alert('Delete weigh-in', `Delete ${fmtW(r.weight)} on ${prettyDate(r.date)}?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => { await deleteBodyWeight(r.id); emitChange(); refreshWeighInReminder().catch(() => {}); } },
    ]);
  }

  const latest = rows[0];
  const prev = rows[1];
  const diff = latest && prev ? latest.weight - prev.weight : null;
  const pts = rows.slice(0, 12).reverse();
  const W = 300, H = 70, P = 6;
  let line = null;
  if (pts.length >= 2) {
    const vals = pts.map(r => toDisp(r.weight));
    const min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1;
    const xy = vals.map((v, i) => [P + (i * (W - 2 * P)) / (vals.length - 1), P + (1 - (v - min) / span) * (H - 2 * P)]);
    line = { str: xy.map(p => p.join(',')).join(' '), last: xy[xy.length - 1] };
  }

  return (
    <View style={s.card}>
      <View style={s.cardHead}>
        <Text style={s.cardTitle}>Body weight</Text>
        <TouchableOpacity style={s.logBtn} onPress={() => setOpen(true)}>
          <Ionicons name="add" size={16} color={colors.white} />
          <Text style={s.logBtnText}>Log</Text>
        </TouchableOpacity>
      </View>
      {due ? <Text style={s.due}>This week's Sunday weigh-in is due.</Text> : null}
      {latest ? (
        <>
          <View style={s.bigRow}>
            <Text style={s.big}>{fmtW(latest.weight)}</Text>
            {diff != null ? (
              <Text style={[s.diff, { color: Math.abs(diff) < 0.05 ? colors.textMuted : colors.textDim }]}>
                {diff > 0 ? '+' : diff < 0 ? '-' : '±'}{fmtW(Math.abs(diff))} since {prettyDate(prev.date)}
              </Text>
            ) : null}
          </View>
          {line ? (
            <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
              <Polyline points={line.str} fill="none" stroke={colors.accent} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              <Circle cx={line.last[0]} cy={line.last[1]} r={3.5} fill={colors.accent} />
            </Svg>
          ) : null}
          {rows.slice(0, 5).map(r => (
            <TouchableOpacity key={r.id} style={s.entry} onLongPress={() => confirmDelete(r)} delayLongPress={400}>
              <Text style={s.entryDate}>{prettyDate(r.date)}</Text>
              <Text style={s.entryVal}>{fmtW(r.weight)}</Text>
            </TouchableOpacity>
          ))}
          <Text style={s.hint}>Weigh in every Sunday. Long-press an entry to delete it.</Text>
        </>
      ) : (
        <Text style={s.hint}>No weigh-ins yet. Weigh yourself every Sunday and log it here to track your body weight.</Text>
      )}
      <WeighInModal visible={open} onClose={() => setOpen(false)} />
    </View>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'center', padding: spacing.xl },
  box: { backgroundColor: colors.bg2, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, padding: spacing.lg, alignItems: 'center' },
  iconWrap: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.accentGlow, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.sm },
  title: { fontSize: font.lg, fontWeight: '800', color: colors.text },
  sub: { fontSize: font.sm, color: colors.textMuted, textAlign: 'center', marginTop: spacing.xs, lineHeight: 19 },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.lg },
  input: { minWidth: 130, backgroundColor: colors.bg3, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, color: colors.text, fontSize: 30, fontWeight: '800', textAlign: 'center', paddingVertical: spacing.sm, paddingHorizontal: spacing.md },
  unit: { fontSize: font.lg, color: colors.textDim, fontWeight: '700' },
  last: { fontSize: font.xs, color: colors.textMuted, marginTop: spacing.sm },
  btnRow: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.lg, alignSelf: 'stretch' },
  later: { flex: 1, paddingVertical: spacing.md, alignItems: 'center', borderRadius: radius.full, borderWidth: 1, borderColor: colors.border },
  laterText: { color: colors.textDim, fontWeight: '700', fontSize: font.base },
  save: { flex: 1, paddingVertical: spacing.md, alignItems: 'center', borderRadius: radius.full, backgroundColor: colors.accent },
  saveText: { color: colors.white, fontWeight: '800', fontSize: font.base },
  card: { backgroundColor: colors.bgCard, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: spacing.md, gap: spacing.sm, marginBottom: spacing.md },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cardTitle: { fontSize: font.md, fontWeight: '700', color: colors.text },
  logBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.accent, borderRadius: radius.full, paddingHorizontal: spacing.md, paddingVertical: 6 },
  logBtnText: { color: colors.white, fontWeight: '700', fontSize: font.sm },
  due: { fontSize: font.sm, color: colors.warning || colors.accent, fontWeight: '600' },
  bigRow: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm, flexWrap: 'wrap' },
  big: { fontSize: 28, fontWeight: '800', color: colors.text },
  diff: { fontSize: font.sm, fontWeight: '600' },
  entry: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: spacing.sm, borderTopWidth: 1, borderTopColor: colors.borderDim },
  entryDate: { fontSize: font.sm, color: colors.textDim },
  entryVal: { fontSize: font.sm, color: colors.text, fontWeight: '700' },
  hint: { fontSize: font.xs, color: colors.textMuted, lineHeight: 16 },
});
