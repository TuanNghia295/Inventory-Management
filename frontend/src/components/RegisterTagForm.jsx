import React, { useState } from 'react';
import { ASSET_CATEGORIES } from '../api.js';

// Inline "register an unknown RFID tag" form, shared by the exceptions panel
// and the unknown-item actions inside an activity card.
export default function RegisterTagForm({ rfidTag, t, defaultUpn = '', onSubmit, onCancel }) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState('IT');
  const [upn, setUpn] = useState(defaultUpn);

  return (
    <span className="exc-form">
      <input placeholder={t('regName')} value={name} onChange={(e) => setName(e.target.value)} />
      <select value={category} onChange={(e) => setCategory(e.target.value)}>
        {ASSET_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
      <input placeholder="UPN" value={upn} onChange={(e) => setUpn(e.target.value)} />
      <button
        className="btn primary"
        onClick={() => onSubmit({ rfidTag, name: name || rfidTag, category, upn: upn || null })}
      >
        {t('regSave')}
      </button>
      <button className="btn ghost" onClick={onCancel}>{t('cancel')}</button>
    </span>
  );
}
