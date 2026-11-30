import './StartupEcosystem.css';

// Plain-text names only: program participation, technology use and DPIIT recognition, not sponsorship.
const ORGANISATIONS = [
  { name: 'Microsoft', subtitle: 'Microsoft for Startups' },
  { name: 'Anthropic', subtitle: 'Startup Program' },
  { name: 'Zoho', subtitle: 'Startup Program' },
  { name: 'Sarvam AI', subtitle: 'Startup Program' },
  { name: 'Ola Maps', subtitle: 'Mapping & Location Technology' },
  { name: 'Startup India', subtitle: 'DPIIT Recognised Startup' },
];

const items = ORGANISATIONS.map(({ name, subtitle }) => (
  <li key={name} className="startup-ecosystem__item">
    <span className="startup-ecosystem__name">{name}</span>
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
