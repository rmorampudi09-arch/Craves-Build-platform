import './StartupEcosystem.css';

// Publicly available logos, unaltered. Subtitles keep program participation, technology use
// and DPIIT recognition distinct; nothing here claims sponsorship or endorsement.
// height is the optical size at the desktop scale (40px = 1em); width/height attrs reserve space.
const ORGANISATIONS = [
  { name: 'Microsoft', subtitle: 'Microsoft for Startups', logo: '/images/ecosystem/microsoft.svg', width: 338, height: 72, size: 38 },
  { name: 'Anthropic', subtitle: 'Startup Program', logo: '/images/ecosystem/anthropic.svg', width: 570, height: 64, size: 23 },
  { name: 'Zoho', subtitle: 'Startup Program', logo: '/images/ecosystem/zoho.svg', width: 1024, height: 450, size: 54 },
  { name: 'Sarvam AI', subtitle: 'Startup Program', logo: '/images/ecosystem/sarvam-ai.svg', width: 202, height: 32, size: 27 },
  { name: 'Ola Maps', subtitle: 'Mapping & Location Technology', logo: '/images/ecosystem/ola-maps.svg', width: 214, height: 34, size: 32 },
  { name: 'Startup India', subtitle: 'DPIIT Recognised Startup', logo: '/images/ecosystem/startup-india.png', width: 300, height: 82, size: 50 },
];

const items = ORGANISATIONS.map(({ name, subtitle, logo, width, height, size }) => (
  <li key={name} className="startup-ecosystem__item">
    <span className="startup-ecosystem__logo">
      <img src={logo} alt={name} width={width} height={height} style={{ height: `${size / 40}em` }} decoding="async" />
    </span>
    <span className="startup-ecosystem__subtitle">{subtitle}</span>
  </li>
));

const StartupEcosystem = () => (
  <section className="startup-ecosystem" aria-labelledby="startup-ecosystem-title">
    <p className="startup-ecosystem__label">OUR STARTUP ECOSYSTEM</p>
    <h2 id="startup-ecosystem-title" className="startup-ecosystem__title">Powered by Innovation</h2>

    {/* Focusable so keyboard users can pause the marquee, or scroll it when motion is reduced. */}
    <div className="startup-ecosystem__viewport" role="region" aria-label="Startup ecosystem organisations" tabIndex={0}>
      <div className="startup-ecosystem__track">
        <ul className="startup-ecosystem__list">{items}</ul>
        <ul className="startup-ecosystem__list startup-ecosystem__list--clone" aria-hidden="true">{items}</ul>
      </div>
    </div>

    <p className="startup-ecosystem__tagline">INNOVATION&nbsp;· TECHNOLOGY&nbsp;· ENTREPRENEURSHIP</p>
  </section>
);

export default StartupEcosystem;
