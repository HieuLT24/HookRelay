import React, { useEffect, useRef, useState } from 'react';
import EndpointsPage from '../endpoints/EndpointsPage';
import ApiKeysPage from '../api-keys/ApiKeysPage';
import EventsPage from '../events/EventsPage';
import './delivery.css';

const pages = {
  deliveries: { title: 'Deliveries', description: 'Follow each event from acceptance to delivery.' },
  endpoints: { title: 'Endpoints', description: 'Manage the receivers subscribed to your events.' },
  events: { title: 'Events', description: 'Submit an event with a producer API key.' },
  apiKeys: { title: 'API keys', description: 'Manage credentials for your producer applications.' },
  settings: { title: 'Settings', description: 'Workspace delivery preferences.' },
  account: { title: 'Account details', description: 'Your signed-in HookRelay account.' },
};

function DeliveryPage({ user, auth, onSignOut }) {
  const [activeView, setActiveView] = useState('deliveries');
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenu = useRef(null);
  const page = pages[activeView];
  const initials = user.email.slice(0, 2).toUpperCase();

  useEffect(() => {
    if (!userMenuOpen) return;
    function dismiss(event) {
      if (event.type === 'keydown' && event.key !== 'Escape') return;
      if (event.type === 'keydown' || !userMenu.current?.contains(event.target)) {
        setUserMenuOpen(false);
        if (event.type === 'keydown') userMenu.current?.querySelector('button')?.focus();
      }
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', dismiss);
    };
  }, [userMenuOpen]);

  function navigate(view) {
    setActiveView(view);
    setUserMenuOpen(false);
  }

  function navigationButton(view, icon, label) {
    return (
      <button className={`engine-nav-item ${activeView === view ? 'is-current' : ''}`}
        type="button" aria-current={activeView === view ? 'page' : undefined}
        onClick={() => navigate(view)}>
        <span aria-hidden="true">{icon}</span>{label}
      </button>
    );
  }

  return (
    <main className="engine-shell">
      <aside className="engine-sidebar">
        <div className="engine-brand"><span className="engine-brand-mark" aria-hidden="true"><i /></span><span>HookRelay</span></div>
        <div className="workspace-switcher">
          <span className="workspace-avatar" aria-hidden="true">{initials}</span>
          <span><small>Workspace</small><strong title={user.email}>{user.email}</strong></span>
        </div>
        <nav className="engine-nav" aria-label="Main navigation">
          <p>Operate</p>
          {navigationButton('deliveries', '↗', 'Deliveries')}
          {navigationButton('endpoints', '◌', 'Endpoints')}
          {navigationButton('events', '⊙', 'Events')}
          <p className="engine-nav-section">Configure</p>
          {navigationButton('apiKeys', '⌘', 'API keys')}
          {navigationButton('settings', '⚙', 'Settings')}
        </nav>

        <div className="sidebar-user" ref={userMenu}>
          {userMenuOpen && <div className="sidebar-user-menu" id="account-options" aria-label="Account options">
            <button type="button" onClick={() => navigate('account')}>Account details</button>
            <button type="button" onClick={onSignOut}>Log in with another account</button>
            <button type="button" onClick={onSignOut}>Log out</button>
          </div>}
          <button className="sidebar-user-trigger" type="button" aria-expanded={userMenuOpen}
            aria-label={`Account menu for ${user.email}`} aria-controls="account-options" onClick={() => setUserMenuOpen((open) => !open)}>
            <span className="sidebar-user-avatar" aria-hidden="true">{initials}</span>
            <span><strong title={user.email}>{user.email}</strong><small>Signed in</small></span>
            <b aria-hidden="true">⌃</b>
          </button>
        </div>
      </aside>

      <section className="engine-content" aria-labelledby="page-title">
        <header className="engine-header">
          <div><h1 id="page-title">{page.title}</h1><p className="engine-subtitle">{page.description}</p></div>
        </header>

        {activeView === 'endpoints' && <EndpointsPage auth={auth} />}
        {activeView === 'apiKeys' && <ApiKeysPage auth={auth} />}
        {activeView === 'events' && <EventsPage />}
        {activeView === 'deliveries' && <section className="console-panel console-unavailable">
          <span className="unavailable-icon" aria-hidden="true">↗</span>
          <h2>Delivery history is not available yet</h2>
          <p>Event acceptance is ready. Delivery processing, attempt history and replay are not available in this version. Accepted events remain pending.</p>
          <div className="console-actions">
            <button className="console-button is-primary" type="button" onClick={() => navigate('endpoints')}>Manage endpoints</button>
            <button className="console-button" type="button" onClick={() => navigate('events')}>Send an event</button>
          </div>
        </section>}
        {activeView === 'settings' && <section className="console-panel console-unavailable">
          <h2>Workspace settings are not available yet</h2>
          <p>Retry policies and outbound security cannot be changed from the console in this version.</p>
        </section>}
        {activeView === 'account' && <section className="console-panel account-panel">
          <h2>Account information</h2>
          <dl className="account-fields">
            <div><dt>Email</dt><dd>{user.email}</dd></div>
            <div><dt>Account ID</dt><dd><code>{user.id}</code></dd></div>
            <div><dt>Created</dt><dd>{new Date(user.createdAt).toLocaleString()}</dd></div>
            <div><dt>Last updated</dt><dd>{new Date(user.updatedAt).toLocaleString()}</dd></div>
          </dl>
          <button className="console-button" type="button" onClick={onSignOut}>Log out</button>
        </section>}
      </section>
    </main>
  );
}

export default DeliveryPage;
