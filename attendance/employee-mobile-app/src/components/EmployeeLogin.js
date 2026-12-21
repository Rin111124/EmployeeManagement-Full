import React, { useRef, useState } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, StatusBar, StyleSheet,
  Text, TextInput, TouchableOpacity, useWindowDimensions, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ArrowRight, Eye, EyeOff, LockKeyhole, ShieldCheck, UserRound } from 'lucide-react-native';
import { colors } from '../theme';
import WorkplaceIllustration from './WorkplaceIllustration';

const sky = '#E6F2FF';

function LoginField({ label, icon: Icon, inputRef, children, ...props }) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={[styles.inputBox, focused && styles.focused]}>
        <View pointerEvents="none"><Icon color={focused ? colors.primary : colors.muted} size={20} /></View>
        <TextInput
          {...props}
          ref={inputRef}
          accessibilityLabel={label}
          style={styles.input}
          placeholderTextColor="#667891"
          autoCapitalize="none"
          autoCorrect={false}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
        />
        {children}
      </View>
    </View>
  );
}

export default function EmployeeLogin({ loginForm, setLoginForm, handleLogin, loading }) {
  const [passwordVisible, setPasswordVisible] = useState(false);
  const passwordInput = useRef(null);
  const { width, height } = useWindowDimensions();
  const tablet = width >= 600;
  const compact = height < 760;
  const EyeIcon = passwordVisible ? EyeOff : Eye;

  return (
    <SafeAreaView style={[styles.screen, tablet && styles.tablet]} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" />
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={[styles.content, tablet && styles.center]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
        >
          <View style={[styles.panel, tablet && styles.tabletPanel]}>
            <View style={[styles.hero, compact && styles.heroCompact]}>
              <View style={styles.brand}>
                <View style={styles.mark}><ShieldCheck color="#FFFFFF" size={31} strokeWidth={2.4} /></View>
                <View style={styles.brandCopy}>
                  <Text style={styles.name}>Industrial<Text style={styles.accent}>HR</Text></Text>
                  <Text style={styles.caption}>CỔNG NHÂN VIÊN</Text>
                </View>
              </View>
              <View style={styles.illustration} pointerEvents="none" aria-hidden>
                <WorkplaceIllustration />
              </View>
            </View>

            <SafeAreaView edges={['bottom']} style={styles.sheet}>
              <View style={[styles.form, width < 360 && styles.narrow, compact && styles.compact]}>
                <Text accessibilityRole="header" style={styles.heading}>Đăng nhập</Text>
                <Text style={styles.description}>Sử dụng tài khoản do công ty cấp.</Text>
                <LoginField
                  label="Tên đăng nhập" icon={UserRound}
                  value={loginForm.username}
                  onChangeText={(username) => setLoginForm({ ...loginForm, username })}
                  autoComplete="username" placeholder="Nhập tên đăng nhập"
                  returnKeyType="next" onSubmitEditing={() => passwordInput.current?.focus()}
                />
                <LoginField
                  label="Mật khẩu" icon={LockKeyhole} inputRef={passwordInput}
                  value={loginForm.password}
                  onChangeText={(password) => setLoginForm({ ...loginForm, password })}
                  secureTextEntry={!passwordVisible}
                  autoComplete="current-password" placeholder="Nhập mật khẩu"
                  returnKeyType="done"
                >
                  <TouchableOpacity
                    style={styles.eye}
                    accessibilityRole="button"
                    accessibilityLabel={passwordVisible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    onPress={() => setPasswordVisible(visible => !visible)}
                  >
                    <EyeIcon color={colors.muted} size={21} />
                  </TouchableOpacity>
                </LoginField>
                <TouchableOpacity
                  style={[styles.submit, loading && styles.loading]}
                  onPress={handleLogin} disabled={loading}
                  accessibilityRole="button" accessibilityLabel="Đăng nhập"
                  accessibilityState={{ busy: loading, disabled: loading }}
                >
                  {loading ? <ActivityIndicator color="#FFFFFF" /> : (
                    <>
                      <Text style={styles.submitText}>Đăng nhập</Text>
                      <ArrowRight size={20} color="#FFFFFF" strokeWidth={2.4} />
                    </>
                  )}
                </TouchableOpacity>
              </View>
            </SafeAreaView>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: sky },
  fill: { flex: 1 },
  tablet: { backgroundColor: colors.bg },
  content: { flexGrow: 1 },
  center: { justifyContent: 'center', paddingVertical: 24 },
  panel: { flexGrow: 1, width: '100%', alignSelf: 'center', backgroundColor: colors.card },
  tabletPanel: {
    flexGrow: 0, maxWidth: 480, borderRadius: 28, overflow: 'hidden',
    borderWidth: 1, borderColor: colors.border,
  },
  hero: { backgroundColor: sky, paddingTop: 54, gap: 12 },
  heroCompact: { paddingTop: 22, gap: 6 },
  brand: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 20 },
  brandCopy: { flexShrink: 1, gap: 2 },
  mark: { width: 50, height: 50, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
  name: { color: colors.text, fontWeight: '800', fontSize: 26, letterSpacing: -0.9 },
  accent: { color: colors.primary },
  caption: { fontSize: 11, fontWeight: '700', color: '#3F5A80', letterSpacing: 1.8 },
  illustration: { width: '100%', aspectRatio: 400 / 174 },
  sheet: { flexGrow: 1, marginTop: -28, borderTopLeftRadius: 28, borderTopRightRadius: 28, backgroundColor: colors.card },
  form: { width: '100%', maxWidth: 464, alignSelf: 'center', paddingHorizontal: 28, paddingTop: 32, paddingBottom: 18, gap: 20 },
  narrow: { paddingHorizontal: 20 },
  compact: { paddingTop: 20, gap: 14, paddingBottom: 10 },
  heading: { fontSize: 29, fontWeight: '800', letterSpacing: -0.8, color: colors.text },
  description: { marginTop: -12, marginBottom: 6, color: colors.muted, fontSize: 15, lineHeight: 22 },
  field: { gap: 8 },
  label: { color: colors.text, fontSize: 15, lineHeight: 21, fontWeight: '600' },
  inputBox: {
    flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1,
    borderColor: '#C5D2E3', borderRadius: 13, backgroundColor: colors.surface, paddingLeft: 15,
  },
  focused: { backgroundColor: colors.card, borderColor: colors.primary },
  input: {
    minHeight: 52, flex: 1, minWidth: 0, paddingRight: 8, paddingVertical: 12,
    fontSize: 16, color: colors.text, ...Platform.select({ web: { outlineStyle: 'none' } }),
  },
  eye: { width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  submit: {
    minHeight: 54, marginTop: 6, paddingVertical: 14, borderRadius: 13, backgroundColor: colors.primary,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
  },
  submitText: { color: '#FFFFFF', fontSize: 17, fontWeight: '700' },
  loading: { backgroundColor: colors.primaryDark },
});
