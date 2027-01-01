import { useState } from 'react';

const FIELDS = ['baseUrl', 'email', 'noteZone', 'jiraZone'];
const fromSettings = (settings) => ({ ...Object.fromEntries(FIELDS.map((field) => [field, settings[field] ?? ''])), token: '' });
const failed = (error) => ({ ok: false, status: 'error', message: error?.message || 'Time Log could not do that.' });

// The Jira site, email, API token and time zones. The token box only ever takes a token in: the page is
// told whether one is saved, never what it is. Saving goes to the main process, which keeps the token in the
// keychain and the rest in the app's data folder.
export default function JiraSettings({ settings, onSaved, onDone }) {
  const [form, setForm] = useState(() => fromSettings(settings));
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState(null);
  const [working, setWorking] = useState(false);
  const dirty = Boolean(form.token) || FIELDS.some((field) => form[field].trim() !== (settings[field] ?? ''));
  // Editing a box clears what was said about its old value.
  const update = (field) => (event) => {
    setForm((current) => ({ ...current, [field]: event.target.value }));
    setErrors((current) => ({ ...current, [field]: '' }));
    setMessage(null);
  };

  const save = async () => {
    setWorking(true);
    const result = await window.timeLog.saveJiraSettings(form).catch(failed);
    setWorking(false);
    if (!result.ok) { setErrors(result.errors ?? {}); setMessage(result.message ? { kind: 'error', text: result.message } : null); return null; }
    setErrors({});
    setForm(fromSettings(result.settings));
    setMessage({ kind: 'info', text: 'Saved.' });
    onSaved(result.settings);
    return result.settings;
  };

  const test = async () => {
    if (dirty && !await save()) return;
    setWorking(true);
    const result = await window.timeLog.testJira().catch(failed);
    setWorking(false);
    if (result.status !== 'connected') { setMessage({ kind: 'error', text: result.message }); return; }
    setMessage({ kind: 'info', text: `Connected as ${result.name}.`, profileZone: result.profileZone && result.profileZone !== result.jiraZone ? result.profileZone : '' });
  };

  const removeToken = async () => {
    setWorking(true);
    const result = await window.timeLog.removeJiraToken().catch(failed);
    setWorking(false);
    if (!result.ok) { setMessage({ kind: 'error', text: result.message }); return; }
    setMessage({ kind: 'info', text: 'The token was removed from the keychain.' });
    onSaved(result.settings);
  };

  const field = (name, label, help, props = {}) => <div className="jira-field">
    <label htmlFor={`jira-${name}`}>{label}</label>
    <input id={`jira-${name}`} value={form[name]} onChange={update(name)} aria-invalid={Boolean(errors[name])} aria-describedby={`jira-${name}-help`} autoComplete="off" spellCheck={false} {...props} />
    <p id={`jira-${name}-help`} className="jira-help">{help}</p>
    {errors[name] && <p className="jira-field-error" role="alert">{errors[name]}</p>}
  </div>;

  return <form className="summary-box jira-settings" aria-label="Jira settings" onSubmit={(event) => { event.preventDefault(); save(); }}>
    {field('baseUrl', 'Jira site', 'The address in your browser when Jira is open, up to and including .atlassian.net.', { type: 'url', placeholder: 'https://your-site.atlassian.net' })}
    {field('email', 'Email', 'The email you sign in to Atlassian with.', { type: 'email', placeholder: 'you@example.com' })}
    {field('token', 'API token', <>
      {settings.hasToken ? 'A token is saved. Leave this empty to keep it, or paste a new one to replace it. ' : 'No token is saved yet. '}
      Create one at <code>id.atlassian.com/manage-profile/security/api-tokens</code> with <strong>Create API token</strong>, not the one with scopes.
      {settings.canStoreToken
        ? <> It is kept in the macOS keychain item <code>{settings.keychainItem}</code>, which <code>npm run jira</code> uses too, and it is never shown here again.</>
        : <> This app can only save a token in the macOS keychain, which is not available here.</>}
      {settings.tokenError && <> {settings.tokenError}</>}
    </>, { type: 'password', placeholder: settings.hasToken ? 'Saved in the keychain' : 'Paste your API token', disabled: !settings.canStoreToken })}
    <div className="jira-field-pair">
      {field('noteZone', 'Notes time zone', 'The zone of the times in your notes.', { placeholder: settings.defaults.noteZone })}
      {field('jiraZone', 'Jira time zone', "Your Jira profile's time zone. Test Connection shows it.", { placeholder: settings.defaults.jiraZone })}
    </div>

    {message && <div className={message.kind === 'error' ? 'directory-error jira-message' : 'notice jira-message'} role={message.kind === 'error' ? 'alert' : 'status'}>
      {message.text}
      {message.profileZone && <> Your Jira profile time zone is {message.profileZone}. <button type="button" className="link-button" onClick={() => { setForm((current) => ({ ...current, jiraZone: message.profileZone })); setMessage(null); }}>Use {message.profileZone}</button></>}
    </div>}

    <div className="jira-actions">
      <button type="submit" className="button primary" disabled={working || !dirty}>Save</button>
      <button type="button" className="button secondary" disabled={working} onClick={test}>Test Connection</button>
      {settings.hasToken && settings.canStoreToken && <button type="button" className="button secondary" disabled={working} onClick={removeToken}>Remove Token</button>}
      <button type="button" className="button secondary jira-actions-end" disabled={working} onClick={onDone}>Back to Worklogs</button>
    </div>
  </form>;
}
