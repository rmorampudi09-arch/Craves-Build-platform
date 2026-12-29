// Debug only, never merged: walks the app through OTP by itself against mock_server.py.
import {readFileSync, writeFileSync} from 'node:fs';
const edit = (file, pairs) => {
  let text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of pairs) {
    if (text.split(from).length !== 2) throw new Error(`${file}: expected once: ${from}`);
    text = text.replace(from, () => to);
  }
  writeFileSync(file, text);
};
edit('src/core/config/runtimeConfig.ts', [
  ['export function getRuntimeConfig(): RuntimeConfig {', "export function getRuntimeConfig(): RuntimeConfig {\n  if (1 + 1 === 2) return {apiBaseUrl: 'http://127.0.0.1:8787', environment: 'production'};"],
]);
edit('src/features/auth/firebase/firebaseAuth.ts', [
  ['    const credential = await signInWithCustomToken(getAuth(), customToken);\n    return getIdToken(credential.user, true);',
   `    try {\n      if (${process.env.REAL_CALL === 'yes'}) await signInWithCustomToken(getAuth(), customToken);\n    } catch (error) {\n      console.error('CRAVES_DEBUG firebase refused the pretend token', String(error));\n    }\n    return 'pretend-id-token';`],
]);
edit('src/features/auth/screens/RoleSelectionScreen.tsx', [
  ["import React from 'react';", "import React from 'react';\nimport { authService } from '../state/authService';"],
  ['  const continueToSignIn = () => {',
   "  React.useEffect(() => {\n    const timer = setTimeout(async () => {\n      const { role: next } = await (await fetch('http://127.0.0.1:8787/debug/role')).json();\n      selectRole(next);\n      await authService.beginPhone(next, '+919000000000');\n      authTransitionMemory.setPendingPhone('+919000000000');\n      console.error('CRAVES_DEBUG opening OTP as', next);\n      navigation.navigate('OtpVerification', { role: next });\n    }, 8000);\n    return () => clearTimeout(timer);\n    // eslint-disable-next-line react-hooks/exhaustive-deps\n  }, []);\n\n  const continueToSignIn = () => {"],
]);
edit('src/features/auth/screens/OtpVerificationScreen.tsx', [
  ['  finishRef.current = finish;\n', "  finishRef.current = finish;\n  useEffect(() => {\n    const timer = setTimeout(() => {\n      console.error('CRAVES_DEBUG entering the OTP');\n      setCode('123456');\n      finishRef.current('123456');\n    }, 5000);\n    return () => clearTimeout(timer);\n  }, []);\n"],
]);
edit('src/core/observability/globalErrorObservation.ts', [
  ['    captureException(error,', "    console.error('CRAVES_DEBUG FATAL', String(isFatal), String(error), String(error?.stack));\n    captureException(error,"],
]);
