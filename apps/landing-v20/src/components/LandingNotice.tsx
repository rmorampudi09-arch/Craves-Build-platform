import { useEffect, useRef, useState } from 'react';
import { AppleIcon, PlayIcon } from './Navbar/Navbar';
import './LandingNotice.css';

type Notice = { title: string; text: string; href?: string; action?: string; platforms?: boolean };

const PLAY_STORE = 'https://play.google.com/store/apps/details?id=com.cravesapp';
const ANDROID = /Android/i.test(navigator.userAgent);
// An iPad reports itself as a Mac, so a Mac with a touch screen is an iPad.
const APPLE_PHONE = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const IPHONE_SOON: Notice = {
  title: 'The iPhone app is coming soon',
  text: 'Craves is on Google Play today. Until the iPhone app is ready, you can use Craves at craves.in in your browser.',
};

function noticeFor(hash: string, channel?: string): Notice | null {
  if (hash === '#get-app') return APPLE_PHONE ? IPHONE_SOON : { title: 'Get the Craves app', text: 'Which phone do you use?', platforms: true };
  if (hash === '#social') return {
    title: channel ? `Craves on ${channel}` : 'Stay connected with Craves',
    text: 'We will share our official social links here when they are available. You can reach the Craves team through our contact page.',
    href: '/contact', action: 'Contact Craves',
  };
  if (hash === '#chef-guidelines') return {
    title: 'Home chef guidelines',
    text: 'The chef application lists the details and documents needed to get started. Contact our team for guidance on your kitchen, packaging and onboarding.',
    href: '/chef/application', action: 'Open chef application',
  };
  return null;
}

export default function LandingNotice() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [notice, setNotice] = useState<Notice | null>(() => {
    // replace, so Back from Google Play does not land on this link again and bounce the visitor straight back.
    if (ANDROID && window.location.hash === '#get-app') { window.location.replace(PLAY_STORE); return null; }
    return noticeFor(window.location.hash);
  });

  useEffect(() => {
    const openNotice = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href^="#"]') : null;
      if (!anchor) return;
      if (ANDROID && anchor.hash === '#get-app') { event.preventDefault(); window.location.href = PLAY_STORE; return; }
      const next = noticeFor(anchor.hash, anchor.dataset.channel);
      if (next) { event.preventDefault(); setNotice(next); }
    };
    document.addEventListener('click', openNotice);
    return () => document.removeEventListener('click', openNotice);
  }, []);

  useEffect(() => {
    if (!notice || !dialog.current) return;
    const element = dialog.current;
    element.showModal();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { element.close(); document.body.style.overflow = previousOverflow; };
  }, [notice]);

  // Swapping one notice for another closes and reopens the dialog, and the first close's event arrives after the reopen.
  return <dialog ref={dialog} className="landing-notice" aria-labelledby="landing-notice-title"
    aria-describedby="landing-notice-description" onClose={() => { if (!dialog.current?.open) setNotice(null); }}>
    <button type="button" className="landing-notice__close" aria-label="Close" onClick={() => dialog.current?.close()}>×</button>
    <h2 id="landing-notice-title">{notice?.title}</h2>
    <p id="landing-notice-description">{notice?.text}</p>
    {notice?.platforms ? <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
      <a className="btn btn--primary" href={PLAY_STORE} target="_blank" rel="noopener" onClick={() => dialog.current?.close()}><PlayIcon /> Android</a>
      <button type="button" className="btn btn--primary" onClick={() => setNotice(IPHONE_SOON)}><AppleIcon /> iPhone</button>
    </div> : notice?.href ? <a className="btn btn--primary" href={notice.href}>{notice.action}</a> : <button type="button" className="btn btn--primary" onClick={() => dialog.current?.close()}>Got it</button>}
  </dialog>;
}
