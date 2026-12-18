import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { supabase } from './supabase';
import { setSetting } from './database';

export const USERNAME_RULE = '3-20 characters: lowercase letters, numbers and underscores';
export const normalizeUsername = s => String(s || '').trim().toLowerCase().replace(/^@/, '');
export const isValidUsername = s => /^[a-z0-9_]{3,20}$/.test(s);

async function uid() {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not signed in');
  return user.id;
}

export async function getMyProfile() {
  const id = await uid();
  const { data, error } = await supabase.from('profiles').select('username, share_progress, avatar_url').eq('user_id', id).maybeSingle();
  if (error) throw error;
  setSetting('my_avatar_url', (data && data.avatar_url) || '').catch(() => {});
  return data; // null when no username claimed yet
}

// Returns { ok: true } or { ok: false, error: 'invalid' | 'taken' | 'failed', message }
export async function saveUsername(raw, hasProfile) {
  const username = normalizeUsername(raw);
  if (!isValidUsername(username)) return { ok: false, error: 'invalid', message: `Username must be ${USERNAME_RULE}.` };
  const id = await uid();
  const q = hasProfile
    ? supabase.from('profiles').update({ username }).eq('user_id', id)
    : supabase.from('profiles').insert({ user_id: id, username });
  const { error } = await q;
  if (error) {
    if (error.code === '23505') return { ok: false, error: 'taken', message: `"${username}" is already taken. Try another.` };
    return { ok: false, error: 'failed', message: error.message };
  }
  return { ok: true, username };
}

export async function setShareProgress(share) {
  const id = await uid();
  const { error } = await supabase.from('profiles').update({ share_progress: share }).eq('user_id', id);
  if (error) throw error;
}

const REQUEST_MESSAGES = {
  sent: 'Friend request sent.',
  accepted: 'You are now friends!',
  already_friends: 'You are already friends.',
  already_sent: 'You already sent them a request.',
  not_found: 'No user with that username.',
  self: 'That is your own username.',
  need_username: 'Choose your own username first.',
};

export async function sendFriendRequest(raw) {
  const username = normalizeUsername(raw);
  if (!isValidUsername(username)) return { ok: false, message: `Usernames are ${USERNAME_RULE}.` };
  const { data, error } = await supabase.rpc('send_friend_request', { p_username: username });
  if (error) return { ok: false, message: error.message };
  return { ok: data === 'sent' || data === 'accepted', code: data, message: REQUEST_MESSAGES[data] || String(data) };
}

export async function respondToRequest(friendshipId, accept) {
  const { error } = await supabase.rpc('respond_friend_request', { p_id: friendshipId, p_accept: accept });
  if (error) throw error;
}

export async function removeFriendship(friendshipId) {
  const { error } = await supabase.from('friendships').delete().eq('id', friendshipId);
  if (error) throw error;
}

export async function listFriends() {
  const { data, error } = await supabase.rpc('my_friends');
  if (error) throw error;
  return data || [];
}

export async function getFriendOverview(friendId) {
  const { data, error } = await supabase.rpc('friend_overview', { p_friend: friendId });
  if (error) throw error;
  return data;
}

export async function getFriendMuscleWeeks(friendId, days = 90) {
  const { data, error } = await supabase.rpc('friend_muscle_weeks', { p_friend: friendId, p_days: days });
  if (error) throw error;
  return (data || []).map(r => ({ ...r, volume: Number(r.volume) || 0, sets: Number(r.sets) || 0, hard_sets: Number(r.hard_sets) || 0 }));
}

// ── Profile picture ────────────────────────────────────────────────
// The user picks a photo and drags a SQUARE crop box over the part they want (Android's cropper, locked to 1:1).
// The result is centre-cropped to a square again as a safety net, then scaled to 400x400, so a picture is never
// squashed or stretched. It is shown as a circle everywhere.

const AVATAR_SIZE = 400;

// source: 'library' | 'camera'. Returns { base64, uri } or null when cancelled.
export async function pickAvatar(source = 'library') {
  const options = { mediaTypes: ImagePicker.MediaTypeOptions.Images, allowsEditing: true, aspect: [1, 1], quality: 1 };
  let result;
  if (source === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw new Error('Camera permission was denied.');
    result = await ImagePicker.launchCameraAsync(options);
  } else {
    result = await ImagePicker.launchImageLibraryAsync(options);
  }
  if (!result || result.canceled || !result.assets || !result.assets.length) return null;
  const asset = result.assets[0];
  const actions = [];
  const w = asset.width || 0, h = asset.height || 0;
  if (w && h && w !== h) {
    const side = Math.min(w, h);
    actions.push({ crop: { originX: Math.floor((w - side) / 2), originY: Math.floor((h - side) / 2), width: side, height: side } });
  }
  actions.push({ resize: { width: AVATAR_SIZE, height: AVATAR_SIZE } });
  const out = await ImageManipulator.manipulateAsync(asset.uri, actions, {
    compress: 0.8, format: ImageManipulator.SaveFormat.JPEG, base64: true,
  });
  return { base64: out.base64, uri: out.uri };
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function base64ToBytes(b64) {
  const clean = String(b64).replace(/[^A-Za-z0-9+/]/g, '');
  const bytes = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let buf = 0, bits = 0, j = 0;
  for (let i = 0; i < clean.length; i++) {
    buf = (buf << 6) | B64.indexOf(clean[i]);
    bits += 6;
    if (bits >= 8) { bits -= 8; bytes[j++] = (buf >> bits) & 0xff; }
  }
  return bytes.subarray(0, j);
}

// Uploads to avatars/<user id>/avatar.jpg and saves the public URL on the profile. Needs a username (profile row).
export async function uploadAvatar(base64) {
  const id = await uid();
  const path = `${id}/avatar.jpg`;
  const { error } = await supabase.storage.from('avatars').upload(path, base64ToBytes(base64), { contentType: 'image/jpeg', upsert: true });
  if (error) throw error;
  const { data } = supabase.storage.from('avatars').getPublicUrl(path);
  const url = `${data.publicUrl}?v=${Date.now()}`; // new URL each time so phones do not show a cached old picture
  const { error: e2 } = await supabase.from('profiles').update({ avatar_url: url }).eq('user_id', id);
  if (e2) throw e2;
  await setSetting('my_avatar_url', url);
  return url;
}

export async function removeAvatar() {
  const id = await uid();
  await supabase.storage.from('avatars').remove([`${id}/avatar.jpg`]);
  const { error } = await supabase.from('profiles').update({ avatar_url: null }).eq('user_id', id);
  if (error) throw error;
  await setSetting('my_avatar_url', '');
}
