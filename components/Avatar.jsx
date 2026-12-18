import { useState, useEffect } from 'react';
import { View, Text, Image, StyleSheet } from 'react-native';
import { colors } from '../constants/theme';

// Round profile picture. The image is always "cover"-fitted into the circle (never squashed); with no picture,
// or if it fails to load, the first letter of the username is shown instead.
export default function Avatar({ url, name, size = 40, style }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [url]);
  const round = { width: size, height: size, borderRadius: size / 2 };
  if (url && !failed) {
    return <Image source={{ uri: url }} style={[round, s.img, style]} resizeMode="cover" onError={() => setFailed(true)} />;
  }
  const letter = String(name || '?').trim().charAt(0).toUpperCase() || '?';
  return (
    <View style={[round, s.fallback, style]}>
      <Text style={[s.letter, { fontSize: size * 0.42 }]}>{letter}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  img: { backgroundColor: colors.bg3 },
  fallback: { backgroundColor: colors.accentGlow, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border },
  letter: { color: colors.accent, fontWeight: '800' },
});
