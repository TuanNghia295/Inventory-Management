import React, { useEffect, useState } from 'react';
import { api, ACTIVITY_TYPES } from './api.js';

export default function App() {
  const [activities, setActivities] = useState([]);
  const [outstanding, setOutstanding] = useState([]);
  const [summary, setSummary] = useState(null);

  async function load() {
    const [acts, out, sum] = await Promise.all([
      api.activities(),
      api.outstanding(),
      api.summary(),
    ]);
    setActivities(acts);
    setOutstanding(out);
    setSummary(sum);
  }

  useEffect(() => {
    load();
  }, []);

  async function onConfirm(id, type) {
    await api.confirm(id, type);
    load();
  }
  async function onReject(id) {
    await api.reject(id);
    load();
  }
  async function onRegroup() {
    await api.regroup();
    load();
  }

  return (
    <div className="wrap">
      <header>
        <h1>RFID Movement Auto Grouping</h1>
        <button className="btn ghost" onClick={onRegroup}>↻ Re-run grouping</button>
      </header>

      {summary && (
        <div className="stats">
          <Stat label="Activities" value={summary.total} />
          <Stat label="Pending" value={summary.pending} accent="amber" />
          <Stat label="Confirmed" value={summary.confirmed} accent="green" />
          <Stat label="Outstanding" value={summary.outstanding} accent="red" />
          <Stat label="Dupes removed" value={summary.stats?.duplicatesRemoved ?? 0} />
        </div>
      )}

      <h2>Activities to review</h2>
      <div className="cards">
        {activities.map((a) => (
          <ActivityCard key={a.id} a={a} onConfirm={onConfirm} onReject={onReject} />
        ))}
      </div>

      {outstanding.length > 0 && (
        <>
          <h2>⚠ Outstanding (out, not returned)</h2>
          <ul className="outstanding">
            {outstanding.map((o, i) => (
              <li key={i}>
                <b>{o.assetName}</b> — OUT {fmt(o.outTs)} @ {o.gate} ({o.upn})
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function ActivityCard({ a, onConfirm, onReject }) {
  const [type, setType] = useState(a.typeConfirmed || a.typeSuggested);
  const confirmed = a.status === 'CONFIRMED';
  const rejected = a.status === 'REJECTED';
  const pct = Math.round((a.confidence || 0) * 100);
  const conf = pct >= 90 ? 'high' : pct >= 75 ? 'mid' : 'low';

  return (
    <div className={`card ${confirmed ? 'is-confirmed' : ''} ${rejected ? 'is-rejected' : ''}`}>
      <div className="card-head">
        <div>
          <select value={type} onChange={(e) => setType(e.target.value)} disabled={confirmed || rejected}>
            {ACTIVITY_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
          <span className={`badge ${conf}`}>{pct}%</span>
        </div>
        <span className="meta">{a.upn} · {a.gate} · {a.activityDate}</span>
      </div>

      <ul className="items">
        {a.items.map((it, i) => (
          <li key={i}>
            <span>{it.assetName} <em>({it.category})</em></span>
            <span className={`pill ${it.pairStatus === 'OPEN' ? 'open' : ''}`}>
              {it.durationMin != null ? `${it.durationMin}m` : it.pairStatus}
            </span>
          </li>
        ))}
      </ul>

      <div className="card-actions">
        {confirmed ? (
          <span className="status ok">✓ Confirmed as {a.typeConfirmed}</span>
        ) : rejected ? (
          <span className="status bad">✕ Rejected</span>
        ) : (
          <>
            <button className="btn primary" onClick={() => onConfirm(a.id, type)}>Confirm</button>
            <button className="btn ghost" onClick={() => onReject(a.id)}>Reject</button>
          </>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value, accent }) {
  return (
    <div className={`stat ${accent || ''}`}>
      <div className="stat-val">{value}</div>
      <div className="stat-lbl">{label}</div>
    </div>
  );
}

function fmt(ts) {
  return ts ? new Date(ts).toLocaleTimeString() : '—';
}
