/* Test copy only: taps, types and scrolls from inside the app, told by the sample server (/__cmd). Reads React's own tree. */
const LOCAL = 'http://127.0.0.1:4010';
const roots = new Set();
globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
  renderers: new Map(), supportsFiber: true, inject: () => 1, checkDCE() {}, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {}, setStrictMode() {},
  onCommitFiberRoot(_id, root) { roots.add(root); },
};
const {Alert, Dimensions} = require('react-native');
const alerts = [];
const nativeAlert = Alert.alert.bind(Alert);
Alert.alert = (title, message, buttons, options) => {
  alerts.push({title, message, buttons: buttons || [{text: 'OK'}]});
  if (globalThis.__realAlerts) nativeAlert(title, message, buttons, options);
};
const errors = [];
const oldError = console.error;
console.error = (...a) => { errors.push(a.map(String).join(' ').slice(0, 300)); oldError(...a); };

const kids = f => { const out = []; for (let c = f.child; c; c = c.sibling) out.push(c); return out; };
const host = f => f.tag === 5 || f.tag === 27;
function text(f, depth = 0) {
  if (f.tag === 6) return String(f.memoizedProps);
  if (host(f) && f.child === null && typeof f.memoizedProps?.children !== 'object' && f.memoizedProps?.children !== undefined) return String(f.memoizedProps.children);
  return depth > 60 ? '' : kids(f).map(k => text(k, depth + 1)).filter(Boolean).join(' ');
}
function firstHost(f) { if (host(f)) return f; for (const k of kids(f)) { const h = firstHost(k); if (h) return h; } return null; }
function rect(f) {
  const h = firstHost(f); if (!h?.stateNode?.node) return null;
  let r = null;
  globalThis.nativeFabricUIManager.measureInWindow(h.stateNode.node, (x, y, w, hh) => { r = {x, y, w, h: hh}; });
  return r;
}
/** Only what is in front: the open tab, the last page of a stack, the last pop-up. */
function front() {
  let modal = null; const all = [];
  const walk = f => {
    const t = typeof f.type === 'string' ? f.type : '';
    if (/RNS.*Screen$/.test(t) && f.memoizedProps?.activityState === 0) return;
    if (f.tag === 22 && f.memoizedState !== null) return;
    if (/^RNSScreenStack$/.test(t)) {
      const pages = []; const find = x => { if (typeof x.type === 'string' && /RNS.*Screen$/.test(x.type)) pages.push(x); else kids(x).forEach(find); };
      kids(f).forEach(find); if (pages.length) { walk(pages[pages.length - 1]); return; }
    }
    if (/ModalHostView|FullWindowOverlay/.test(t) && f.memoizedProps?.visible !== false) modal = f;
    all.push(f); kids(f).forEach(walk);
  };
  roots.forEach(r => walk(r.current));
  if (!modal) return {all, modal: false};
  const inside = []; const w2 = f => { inside.push(f); kids(f).forEach(w2); }; w2(modal);
  return {all: inside, modal: true};
}
const label = f => { const p = f.memoizedProps || {}; return `${p.accessibilityLabel || ''}`.trim() || text(f).trim() || p.testID || ''; };
const onScreen = r => { const {width, height} = Dimensions.get('window'); return r && r.w > 0 && r.h > 0 && r.x + r.w > 2 && r.x < width - 2 && r.y + r.h > 2 && r.y < height - 2; };
function matches(kind, match) {
  const rx = new RegExp(match, 'i');
  return front().all.filter(f => f.memoizedProps && typeof f.memoizedProps === 'object' && typeof f.memoizedProps[kind] === 'function' && typeof f.type !== 'string' && rx.test(label(f)))
    .map(f => ({f, r: rect(f), l: label(f)})).filter(x => x.r);
}
const pick = (list, last) => { const seen = list.filter(x => onScreen(x.r)); const use = seen.length ? seen : list; use.sort((a, b) => a.l.length - b.l.length); return last ? use[use.length - 1] : use[0]; };
function scrollers() {
  return front().all.filter(f => f.tag === 1 && typeof f.stateNode?.scrollTo === 'function' && !f.memoizedProps.horizontal).map(f => ({f, r: rect(f)})).filter(x => x.r && x.r.h > 120 && onScreen(x.r));
}
const offsets = new WeakMap();
const event = {nativeEvent: {}, persist() {}, preventDefault() {}, stopPropagation() {}};
const actions = {
  tap({match, last}) {
    const hit = pick(matches('onPress', match).filter(x => !x.f.memoizedProps.disabled), last);
    if (!hit) { const off = matches('onPress', match).length; return {ok: false, why: off ? 'switched off' : 'not found'}; }
    hit.f.memoizedProps.onPress(event); return {ok: true, hit: hit.l.slice(0, 80), at: hit.r, offScreen: !onScreen(hit.r)};
  },
  type({match, text: value, focus = true, submit}) {
    const hit = pick(matches('onChangeText', match)); if (!hit) return {ok: false, why: 'no field'};
    const input = firstHost(hit.f); if (focus) globalThis.__focus?.(input);
    if (value !== undefined) hit.f.memoizedProps.onChangeText(value);
    if (submit) hit.f.memoizedProps.onSubmitEditing?.({nativeEvent: {text: value}});
    return {ok: true, hit: hit.l || hit.f.memoizedProps.placeholder, at: hit.r};
  },
  toggle({match}) { const hit = pick(matches('onValueChange', match)); if (!hit) return {ok: false}; hit.f.memoizedProps.onValueChange(!hit.f.memoizedProps.value); return {ok: true}; },
  scroll({y, to}) {
    const s = scrollers().sort((a, b) => b.r.h * b.r.w - a.r.h * a.r.w)[0]; if (!s) return {ok: false, why: 'nothing scrolls'};
    let goal = y; const now = offsets.get(s.f.stateNode) || 0;
    if (to) { const rx = new RegExp(to, 'i'); const hit = front().all.filter(f => host(f) && rx.test(label(f))).map(f => ({r: rect(f), n: label(f).length})).filter(x => x.r && x.r.h > 0).sort((a, b) => a.n - b.n)[0]; if (!hit) return {ok: false, why: 'not found'}; goal = Math.max(0, now + hit.r.y - s.r.y - s.r.h / 3); }
    s.f.stateNode.scrollTo({y: goal, animated: false}); offsets.set(s.f.stateNode, goal); return {ok: true, y: goal, h: s.r.h};
  },
  alert({match, real}) {
    if (real !== undefined) { globalThis.__realAlerts = real; return {ok: true}; }
    const a = alerts.pop(); if (!a) return {ok: false, why: 'no alert'};
    const b = a.buttons.find(x => new RegExp(match, 'i').test(x.text || '')); b?.onPress?.(); return {ok: Boolean(b), title: a.title, message: a.message, buttons: a.buttons.map(x => x.text)};
  },
  look() {
    const {all, modal} = front(); const {width, height, fontScale} = Dimensions.get('window'); const words = [], faults = new Set();
    for (const f of all) {
      if (!host(f)) continue; const p = f.memoizedProps || {}; const isText = /^RCT(Text|VirtualText)$|Paragraph/.test(f.type);
      const wants = isText || p.accessibilityRole || typeof p.onClick === 'function' || p.accessible;
      if (!wants) continue; const r = rect(f); if (!onScreen(r)) continue; const l = label(f).slice(0, 60);
      if (isText && l) {
        words.push(l);
        let q = f.return; while (q && !(host(q) && (q.memoizedProps?.accessible || typeof q.memoizedProps?.onClick === 'function'))) q = q.return;
        const b = q && rect(q); if (b && b.w > 0 && (r.x + r.w > b.x + b.w + 1 || r.x < b.x - 1)) faults.add(`spills out of its button: '${l}' ${Math.round(r.x + r.w - b.x - b.w)} pt`);
        if (r.x < -1 && r.x + r.w < width && r.x > -40 || (r.x + r.w > width + 1 && r.x < width * .4 && r.w <= width * 1.3)) faults.add(`past the edge: '${l}' x=${Math.round(r.x)} w=${Math.round(r.w)}`);
      }
      const role = p.accessibilityRole || p.role; const slop = typeof p.hitSlop === 'number' ? p.hitSlop * 2 : p.hitSlop ? (p.hitSlop.top || 0) + (p.hitSlop.bottom || 0) : 0;
      if (/^(button|switch|checkbox|radio|link|tab|imagebutton)$/.test(role || '')) { if (r.h + slop < 28) faults.add(`small: '${l}' ${Math.round(r.w)}x${Math.round(r.h)} touch ${Math.round(r.h + slop)}`); if (!l) faults.add(`no name: button at ${Math.round(r.x)},${Math.round(r.y)}`); }
    }
    return {ok: true, modal, words: [...new Set(words)], faults: [...faults], alerts: alerts.map(a => ({title: a.title, message: a.message, buttons: a.buttons.map(b => b.text)})), errors: errors.splice(0), size: {width, height, fontScale}};
  },
};
try { const S = require('react-native/Libraries/Components/TextInput/TextInputState').default; globalThis.__focus = f => S.focusTextInput(f.stateNode.canonical?.publicInstance || f.ref?.current); } catch {}
setInterval(async () => {
  try {
    const cmd = await (await fetch(`${LOCAL}/__cmd`)).json(); if (!cmd.do) return;
    let out; try { out = actions[cmd.do](cmd); } catch (e) { out = {ok: false, why: String(e && e.stack).slice(0, 400)}; }
    await fetch(`${LOCAL}/__did`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({id: cmd.id, ...out})});
  } catch {}
}, 150);
