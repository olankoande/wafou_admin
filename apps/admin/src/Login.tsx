import { useState, type FormEvent } from 'react';
import { useLogin, useTranslate } from 'react-admin';
import { Alert, Box, Button, CircularProgress, Stack, TextField, Typography } from '@mui/material';
import ArrowForwardRounded from '@mui/icons-material/ArrowForwardRounded';
import QRCode from 'qrcode';
import { LanguageSwitch, Wordmark } from './components';
import { api } from './api';
import { nextStep } from './authProvider';

type Step = 'credentials' | 'otp' | 'setup' | 'codes';

export function AdminLogin() {
  const login = useLogin();
  const t = useTranslate();
  const [step, setStep] = useState<Step>('credentials');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [factor, setFactor] = useState<'totp' | 'recoverycode'>('totp');
  const [challengeId, setChallengeId] = useState('');
  const [setup, setSetup] = useState<{ secret: string; qr: string }>();
  const [codes, setCodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const reset = (message = '') => { void api.signOut(); setStep('credentials'); setOtp(''); setPassword(''); setError(message); };
  // Le serveur décide de l'étape suivante : accès accordé, second facteur à saisir, ou activation de la MFA à faire.
  const advance = async () => {
    const next = await nextStep();
    if (next === 'ready') {
      try { await login({}); } catch { reset('app.errors.accessDenied'); }
    } else if (next === 'otp') await startChallenge('totp');
    else if (next === 'setup') await beginSetup();
    else if (next === 'offline') { setError('app.errors.requestFailed'); setStep('credentials'); }
    else reset('app.errors.accessDenied');
  };
  const startChallenge = async (selected: 'totp' | 'recoverycode') => {
    const challenge = await api.mfa.challenge(selected);
    if (challenge.error) return reset('app.errors.loginFailed');
    setFactor(selected); setChallengeId(challenge.data); setOtp(''); setStep('otp');
  };
  const beginSetup = async () => {
    let result = await api.mfa.begin();
    if (result.error?.status === 409) { await api.mfa.cancel(); result = await api.mfa.begin(); }
    if (result.error) return reset('app.errors.requestFailed');
    setSetup({ secret: result.data.secret, qr: await QRCode.toDataURL(result.data.uri, { margin: 1, width: 224 }) });
    setOtp(''); setStep('setup');
  };
  const run = (action: () => Promise<void>) => async (event: FormEvent) => {
    event.preventDefault(); setError(''); setBusy(true);
    try { await action(); } catch { setError('app.errors.requestFailed'); } finally { setBusy(false); }
  };
  const submitCredentials = run(async () => {
    const { error: failure } = await api.signIn(email.trim(), password);
    if (failure) { setError(failure.status === 0 ? 'app.errors.requestFailed' : 'app.errors.loginFailed'); return; }
    await advance();
  });
  const submitOtp = run(async () => {
    const { error: failure } = await api.mfa.answer(challengeId, otp.replace(/\s/g, ''));
    if (failure) { setOtp(''); setError(failure.status === 0 ? 'app.errors.requestFailed' : 'mfa.invalid'); return; }
    await advance();
  });
  const submitSetup = run(async () => {
    const verified = await api.mfa.verify(otp.replace(/\s/g, ''));
    if (verified.error) { setOtp(''); setError('mfa.invalid'); return; }
    const enabled = await api.mfa.enable();
    if (enabled.error) { setError('app.errors.requestFailed'); return; }
    const recovery = await api.mfa.recoveryCodes();
    if (recovery.error) { setError('app.errors.requestFailed'); return; }
    setCodes(recovery.data.recoveryCodes); setStep('codes');
  });
  const submitCodes = run(advance);
  const codeField = (label: string) => <TextField label={label} name="otp" autoComplete="one-time-code" value={otp} onChange={e => setOtp(e.target.value)} required fullWidth disabled={busy} autoFocus
    slotProps={{ htmlInput: { inputMode: factor === 'recoverycode' && step === 'otp' ? 'text' : 'numeric', maxLength: 32 } }} />;
  const button = (labelKey: string) => <Button type="submit" variant="contained" size="large" disabled={busy} endIcon={busy ? <CircularProgress size={18} color="inherit" /> : <ArrowForwardRounded />} sx={{ py: 1.6, mt: 1 }}>{t(labelKey)}</Button>;
  const titles: Record<Step, string> = { credentials: 'app.loginTitle', otp: 'mfa.otpTitle', setup: 'mfa.setupTitle', codes: 'mfa.codesTitle' };

  return <Box sx={{ minHeight: '100vh', display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, bgcolor: '#fff' }}>
    <Box sx={{ bgcolor: '#173443', color: 'white', p: { md: 7, lg: 10 }, display: { xs: 'none', md: 'flex' }, flexDirection: 'column', justifyContent: 'space-between', position: 'relative', overflow: 'hidden' }}>
      <Wordmark light /><Box sx={{ position: 'absolute', right: -180, top: '25%', width: 520, height: 520, borderRadius: '50%', border: '1px solid #45616d', '&:after': { content: '""', display: 'block', width: 380, height: 380, border: '1px solid #45616d', borderRadius: '50%', m: '68px' } }} />
      <Box sx={{ position: 'relative', maxWidth: 470, my: 10 }}><Box sx={{ width: 46, height: 4, bgcolor: '#ecaa58', mb: 4 }} /><Typography variant="h2" sx={{ fontSize: { md: 42, lg: 50 }, lineHeight: 1.17, fontWeight: 650, letterSpacing: -1.8 }}>{t('app.loginEditorial')}</Typography><Typography sx={{ color: '#b7ccd6', fontSize: 16, lineHeight: 1.8, mt: 3 }}>{t('app.loginDescription')}</Typography></Box>
      <Typography sx={{ fontSize: 12, color: '#9cb4bf' }}>{t('app.secureAccess')}</Typography>
    </Box>
    <Box sx={{ px: 4, py: 4, display: 'flex', flexDirection: 'column' }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center"><Box sx={{ display: { xs: 'block', md: 'none' } }}><Wordmark /></Box><Box sx={{ ml: 'auto' }}><LanguageSwitch /></Box></Stack>
      <Box component="main" sx={{ width: '100%', maxWidth: 380, m: 'auto', py: 6 }}>
        <Typography variant="overline" sx={{ color: '#bc7826', letterSpacing: 2.5, fontWeight: 750 }}>WAFOU / {t('app.administration')}</Typography>
        <Typography component="h1" variant="h4" sx={{ mt: 2, mb: 1.5, fontWeight: 700, letterSpacing: -1.2 }}>{t(titles[step])}</Typography>
        {step === 'credentials' && <Typography color="text.secondary" sx={{ mb: 4 }}>{t('app.loginSubtitle')}</Typography>}
        {step === 'credentials' && <Box component="form" onSubmit={submitCredentials}><Stack spacing={2.5}>
          {error && <Alert severity="error" role="alert">{t(error)}</Alert>}
          <TextField label={t('app.email')} type="email" name="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required fullWidth disabled={busy} />
          <TextField label={t('app.password')} type="password" name="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required fullWidth disabled={busy} />
          {button(busy ? 'app.signingIn' : 'app.signIn')}
        </Stack></Box>}
        {step === 'otp' && <Box component="form" onSubmit={submitOtp}><Stack spacing={2.5}>
          <Typography color="text.secondary">{t(factor === 'totp' ? 'mfa.otpHelp' : 'mfa.recoveryHelp')}</Typography>
          {error && <Alert severity="error" role="alert">{t(error)}</Alert>}
          {codeField(t(factor === 'totp' ? 'mfa.code' : 'mfa.recoveryCode'))}
          {button('mfa.verify')}
          <Button type="button" disabled={busy} onClick={() => void startChallenge(factor === 'totp' ? 'recoverycode' : 'totp')}>{t(factor === 'totp' ? 'mfa.useRecovery' : 'mfa.useApp')}</Button>
          <Button type="button" disabled={busy} onClick={() => reset()}>{t('mfa.cancel')}</Button>
        </Stack></Box>}
        {step === 'setup' && setup && <Box component="form" onSubmit={submitSetup}><Stack spacing={2.5}>
          <Typography color="text.secondary">{t('mfa.setupHelp')}</Typography>
          {error && <Alert severity="error" role="alert">{t(error)}</Alert>}
          <Box component="img" src={setup.qr} alt="QR code" sx={{ width: 224, height: 224, alignSelf: 'center' }} />
          <Typography variant="caption" color="text.secondary">{t('mfa.manualKey')}</Typography>
          <Typography component="code" sx={{ wordBreak: 'break-all', fontSize: 13 }}>{setup.secret}</Typography>
          {codeField(t('mfa.code'))}
          {button('mfa.activate')}
          <Button type="button" disabled={busy} onClick={() => reset()}>{t('mfa.cancel')}</Button>
        </Stack></Box>}
        {step === 'codes' && <Box component="form" onSubmit={submitCodes}><Stack spacing={2.5}>
          <Typography color="text.secondary">{t('mfa.codesHelp')}</Typography>
          {error && <Alert severity="error" role="alert">{t(error)}</Alert>}
          <Box component="ul" sx={{ listStyle: 'none', p: 2, m: 0, bgcolor: '#f4f6f8', borderRadius: 2, fontFamily: 'monospace', fontSize: 15, columns: 2 }}>{codes.map(c => <li key={c}>{c}</li>)}</Box>
          {button('mfa.continue')}
        </Stack></Box>}
      </Box>
      <Typography align="center" color="text.secondary" variant="caption">WAFOU · {t('app.environment')}</Typography>
    </Box>
  </Box>;
}
