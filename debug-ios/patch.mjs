// Debug only, never merged: signs the app in by itself against the sample-data server and opens screens on request.
import {copyFileSync, readFileSync, writeFileSync} from 'node:fs';
const edit = (file, pairs) => {
  let text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of pairs) {
    if (text.split(from).length !== 2) throw new Error(`${file}: expected once: ${from}`);
    text = text.replace(from, () => to);
  }
  writeFileSync(file, text);
};
const LOCAL = 'http://127.0.0.1:4010';
edit('index.js', [["installClientErrorSink('craves');", '']]);
edit('src/core/config/runtimeConfig.ts', [
  ['export function getRuntimeConfig(): RuntimeConfig {', `export function getRuntimeConfig(): RuntimeConfig {\n  if (1 + 1 === 2) return {apiBaseUrl: '${LOCAL}', environment: 'production'};`],
]);
edit('src/features/auth/firebase/firebaseAuth.ts', [
  ['    const credential = await signInWithCustomToken(getAuth(), customToken);\n    return getIdToken(credential.user, true);', "    return 'pretend-id-token';"],
]);
edit('src/features/auth/screens/RoleSelectionScreen.tsx', [
  ["import React from 'react';", "import React from 'react';\nimport { authService } from '../state/authService';"],
  ['  const continueToSignIn = () => {',
   `  React.useEffect(() => {\n    const timer = setTimeout(async () => {\n      const { role: next } = await (await fetch('${LOCAL}/debug/role')).json();\n      if (next === 'NONE') { (globalThis as any).__byHand = true; return; }\n      selectRole(next);\n      await authService.beginPhone(next, '+919000000000');\n      authTransitionMemory.setPendingPhone('+919000000000');\n      navigation.navigate('OtpVerification', { role: next });\n    }, 4000);\n    return () => clearTimeout(timer);\n    // eslint-disable-next-line react-hooks/exhaustive-deps\n  }, []);\n\n  const continueToSignIn = () => {`],
]);
edit('src/features/auth/screens/OtpVerificationScreen.tsx', [
  ['  finishRef.current = finish;\n', "  finishRef.current = finish;\n  useEffect(() => {\n    if (role === undefined || (globalThis as any).__byHand) return undefined;\n    const timer = setTimeout(() => {\n      setCode('123456');\n      finishRef.current('123456');\n    }, 3000);\n    return () => clearTimeout(timer);\n  }, []);\n"],
]);
edit('src/app/navigation/AppNavigator.tsx', [
  ['function dispatchInboundDestination(', `setInterval(() => {\n  fetch('${LOCAL}/__nav').then(r => r.json()).then((j: any) => {\n    if (j?.scroll) (globalThis as any).__scroll?.(j.scroll);\n    if (j?.pop && navigationRef.isReady()) for (let n = 0; n < 3; n++) navigationRef.dispatch({type: 'POP_TO_TOP'} as any);\n    if (j?.name && navigationRef.isReady()) navigationRef.dispatch(CommonActions.navigate({name: j.name, params: j.params}));\n  }).catch(() => undefined);\n}, 700);\n\nfunction dispatchInboundDestination(`],
]);
edit('src/features/home/screens/CustomerHomeScreen.tsx', [['  const listRef = useRef<FlatList<HomeFeedListItem>>(null);', '  const listRef = useRef<FlatList<HomeFeedListItem>>(null);\n  (globalThis as any).__scroll = (y: number) => listRef.current?.scrollToOffset({offset: y, animated: true});']]);
edit('src/features/kitchenProfile/screens/CustomerKitchenProfileScreen.tsx', [['  const insets = useSafeAreaInsets();', '  const insets = useSafeAreaInsets();\n  (globalThis as any).__scroll = (y: number) => scrollRef.current?.scrollTo({y, animated: true});']]);
edit('src/features/customerOrders/query/useOwnRoadRoute.ts', [["'https://craves.in/api/orders'", `'${LOCAL}/road'`]]);
// The app shows https photos only; the sample photos come from this Mac.
for (const file of ['src/features/cart/api/cartApi.ts', 'src/features/cart/api/cartServiceabilityApi.ts']) edit(file, [['/^https:\\/\\//i', '/^https?:\\/\\//i']]);
edit('src/features/dishDetail/api/dishDetailApi.ts', [["return parsed.protocol === 'https:' ? normalized : null;", "return parsed.protocol.startsWith('http') ? normalized : null;"]]);
edit('src/features/kitchenProfile/api/kitchenProfileApi.ts', [["return parsed.protocol === 'https:' ? normalized : null;", "return parsed.protocol.startsWith('http') ? normalized : null;"]]);
edit('src/shared/catalog/customerCatalogPresentationApi.ts', [["return new URL(normalized).protocol === 'https:' ? normalized : null;", "return new URL(normalized).protocol.startsWith('http') ? normalized : null;"]]);
edit('index.js', [["import 'react-native-gesture-handler';", "import './robot';\nimport 'react-native-gesture-handler';"]]);
copyFileSync(new URL('./robot.js', import.meta.url), 'robot.js');
