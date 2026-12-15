import { useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { errorText } from '../i18n/community';

export function CaptainNotice({ ct, message }) {
  if (!message) return null;
  const focusName = () => {
    const input = document.getElementById('team-name');
    input?.focus({ preventScroll: true });
    input?.scrollIntoView({ block: 'center' });
  };
  return (
    <aside className="qt-alert qt-alert-warn qt-captain-notice" aria-labelledby="captain-notice-title">
      <AlertCircle size={20} aria-hidden="true" />
      <div className="qt-alert-row">
        <div>
          <strong id="captain-notice-title">{ct.team.manage.noticeTitle}</strong>
          <p>{message}</p>
        </div>
        <button type="button" className="qt-btn-primary" onClick={focusName}>
          {ct.team.manage.rename}
        </button>
      </div>
    </aside>
  );
}

export function TeamNameForm({ ct, team, onSaved }) {
  const labels = ct.team.manage;
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const name = (draft ?? team.name).trim();

  const submit = async (event) => {
    event.preventDefault();
    if (saving || name === team.name) return;
    const length = Array.from(name).length;
    if (length < 2 || length > 80) {
      setError(labels.invalidName);
      return;
    }
    setSaving(true);
    setError('');
    try {
      const { data, error: err } = await supabase
        .from('teams')
        .update({ name })
        .eq('id', team.id)
        .select('id, name, admin_notice')
        .single();
      if (err) {
        if (err.message === 'registration_closed') setError(labels.renameClosed);
        else if (err.code === '23514' || err.message === 'invalid_team_name') setError(labels.invalidName);
        else if (err.code === 'PGRST116' || err.code === '42501') setError(ct.errors.not_captain);
        else {
          const message = errorText(ct, err);
          setError(message === ct.errors.unknown ? labels.renameFailed : message);
        }
        return;
      }
      onSaved(data);
      setDraft(null);
      setSaved(true);
    } catch {
      setError(ct.errors.network);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="qt-form qt-rename-form" onSubmit={submit} noValidate>
      <label className="qt-field">
        <span>{labels.nameLabel}</span>
        <input
          id="team-name"
          type="text"
          required
          minLength={2}
          maxLength={80}
          value={draft ?? team.name}
          onChange={(event) => {
            setDraft(event.target.value);
            setError('');
            setSaved(false);
          }}
          disabled={saving}
          aria-invalid={error === labels.invalidName}
          aria-describedby={error ? 'team-name-error' : undefined}
        />
      </label>
      {error && <div id="team-name-error" className="qt-portal-field-error" role="alert">{error}</div>}
      <div className="qt-form-actions">
        <button type="submit" className="qt-btn-primary" disabled={saving || name === team.name}>
          {saving ? ct.common.saving : labels.saveName}
        </button>
        {saved && <span role="status">{labels.nameSaved}</span>}
      </div>
    </form>
  );
}
