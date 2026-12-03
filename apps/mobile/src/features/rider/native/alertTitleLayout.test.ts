// The app's tsconfig has no Node types, so declare the little this test uses.
declare const __dirname: string;
const fs: {readFileSync(file: string, encoding: 'utf8'): string} = require('fs');
const path: {join(...parts: string[]): string; dirname(file: string): string} = require('path');
const nodeRequire = require as unknown as {resolve(id: string): string};

// The rider app's alert title (android/app/src/rider/res/layout/alert_title_layout.xml) replaces React Native's by name:
// it only takes effect while React Native still has that layout and looks up that id in it.
const reactNative = path.dirname(nodeRequire.resolve('react-native/package.json'));
const read = (...parts: string[]) => fs.readFileSync(path.join(...parts), 'utf8');
const theirLayout = read(reactNative, 'ReactAndroid/src/main/res/views/alert/layout/alert_title_layout.xml');
const fragment = read(reactNative, 'ReactAndroid/src/main/java/com/facebook/react/modules/dialog/AlertFragment.kt');
const ours = read(__dirname, '../../../../android/app/src/rider/res/layout/alert_title_layout.xml');

it("keeps the rider app's alert title in step with React Native's", () => {
  expect(fragment).toContain('R.layout.alert_title_layout');
  // Ours is a plain TextView: React Native must still look it up as one.
  expect(fragment).toContain('findViewById<TextView>(R.id.alert_title)');
  expect(theirLayout).toContain('android:id="@+id/alert_title"');
  expect(ours).toContain('android:id="@+id/alert_title"');
  // Dark on the white dialog whatever the phone's theme, and never cut short.
  expect(ours).toContain('android:textColor="#261A15"');
  expect(ours).not.toMatch(/singleLine|maxLines|ellipsize/);
});

// A module, so its names don't clash with other script-style tests (riderImports.test.ts) under tsc.
export {};
