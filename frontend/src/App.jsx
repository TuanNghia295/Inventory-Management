import React, { useEffect, useState } from 'react';
import { api, ACTIVITY_TYPES } from './api.js';
import { makeT } from './i18n.js';

export default function App() {
  const [lang, setLang] = useState(() => localStorage.getItem('lang') || 'vi');
  const t = makeT(lang);
  useEffect(() => localStorage.setItem('lang', lang), [lang]);

  const [activities, setActivities] = useState([]);
  const [outstanding, setOutstanding] = useState([]);
  const [inventory, setInventory] = useState(null);
  const [reconcile, setReconcile] = useState([]);
  const [exceptions, setExceptions] = useState([]);
  const [showExc, setShowExc] = useState(false);
  const [assetData, setAssetData] = useState({ rows: [], total: 0, page: 1, pageSize: 10 });
  const [assetDetail, setAssetDetail] = useState(null);
  const [showAssets, setShowAssets] = useState(false);
  const [assetQuery, setAssetQuery] = useState('');
  const [assetStatus, setAssetStatus] = useState('');
  const [assetPage, setAssetPage] = useState(1);
  const [summary, setSummary] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [mergeSel, setMergeSel] = useState(() => new Set());

  // Runs an action, surfacing any failure in the error banner and always
  // clearing `busy` — a rejected request must never leave the UI locked.
  async function run(fn, { blocking = true } = {}) {
    setError('');
    if (blocking) setBusy(true);
    try {
      await fn();
    } catch (e) {
      console.error(e);
      setMessage('');
      setError(e.message || String(e));
    } finally {
      if (blocking) setBusy(false);
    }
  }

  async function load() {
    const [acts, out, sum, inv, rec, exc] = await Promise.all([
      api.activities(),
      api.outstanding(),
      api.summary(),
      api.inventory(),
      api.purposeEvents(),
      api.exceptions(),
    ]);
    setActivities(acts);
    setOutstanding(out);
    setSummary(sum);
    setInventory(inv);
    setReconcile(rec);
    setExceptions(exc);
    await loadAssets();
  }

  async function loadAssets() {
    const data = await api.assets({ q: assetQuery, status: assetStatus, page: assetPage, pageSize: 10 });
    setAssetData(data);
  }

  async function openAsset(ref) {
    setAssetDetail({ loading: true });
    try {
      setAssetDetail(await api.asset(ref));
    } catch (e) {
      console.error(e);
      setAssetDetail({ error: e.message });
    }
  }

  useEffect(() => {
    run(load);
  }, []);

  // Refetch device list when search / filter / page changes (debounced).
  useEffect(() => {
    const id = setTimeout(() => run(loadAssets, { blocking: false }), 250);
    return () => clearTimeout(id);
  }, [assetQuery, assetStatus, assetPage]);

  // Reset to page 1 whenever the search text or status filter changes.
  useEffect(() => { setAssetPage(1); }, [assetQuery, assetStatus]);

  function onConfirm(id, type) {
    return run(async () => {
      await api.confirm(id, type);
      await load();
    });
  }
  function onReject(id) {
    return run(async () => {
      await api.reject(id);
      await load();
    });
  }
  function onSplit(id, assetIds) {
    return run(async () => {
      const r = await api.split(id, assetIds);
      setMessage('✓ ' + t('msgSplit', { n: r.created.items.length, type: r.created.typeSuggested }));
      await load();
    });
  }
  function toggleMerge(id) {
    setMergeSel((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }
  function onMerge() {
    const ids = [...mergeSel];
    return run(async () => {
      const r = await api.merge(ids);
      setMergeSel(new Set());
      setMessage('✓ ' + t('msgMerged', { n: ids.length, type: r.merged.typeSuggested, pct: Math.round(r.merged.confidence * 100) }));
      await load();
    });
  }

  // Wait for the async consumer to persist a whole burst of published logs.
  // Returns once the count has grown AND then stayed stable (burst settled),
  // so we don't regroup on partial data. Bails out if nothing new arrives.
  async function waitForLogs(before) {
    let last = before;
    let stable = 0;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 300));
      const { count } = await api.rawCount();
      if (count > last) { last = count; stable = 0; }
      else { stable += 1; }
      if (count > before && stable >= 3) return; // grew, then settled (~900ms)
      if (count === before && i >= 8) return;     // nothing new (all duplicates)
    }
  }

  function onSimulate() {
    return run(async () => {
      setMessage(t('msgPublishing'));
      const { published } = await api.simulate();
      await waitForLogs(summary?.rawLogs ?? 0);
      await load();
      setMessage('✓ ' + t('msgIngested', { n: published }));
    });
  }

  function onGenerate() {
    return run(async () => {
      setMessage(t('msgGenerating'));
      const { published } = await api.generate(3);
      await waitForLogs(summary?.rawLogs ?? 0);
      await api.regroup();
      await load();
      setMessage('✓ ' + t('msgIngested', { n: published }));
    });
  }

  function onAnomaly() {
    return run(async () => {
      setMessage(t('msgAnomaly'));
      const before = summary?.rawLogs ?? 0;
      const { published } = await api.anomaly();
      await waitForLogs(before);
      await api.regroup();
      await load();
      setShowExc(true); // surface the exceptions modal right away
      setMessage('✓ ' + t('msgAnomalyDone', { n: published }));
    });
  }

  function onResolveException(sig) {
    return run(async () => {
      await api.resolveException(sig, 'ACK');
      setExceptions(await api.exceptions());
    });
  }
  function onRegisterTag(payload) {
    return run(async () => {
      await api.registerTag(payload);
      setMessage('✓ ' + t('msgRegistered', { tag: payload.rfidTag }));
      await load(); // refresh activities (tag info updates immediately) + exceptions
    });
  }
  function onSkipItem(activityId, rfidTag) {
    return run(async () => {
      await api.skipItem(activityId, rfidTag);
      await load();
    });
  }

  function onGroup() {
    return run(async () => {
      setMessage(t('msgGrouping'));
      const res = await api.regroup();
      await load();
      setMessage('✓ ' + t('msgGrouped', { d: res.stats?.duplicatesRemoved ?? 0, n: res.activities }));
    });
  }

  const raw = summary?.rawLogs ?? 0;

  return (
    <div className="wrap">
      <header>
        <div className="header-row">
          <h1>{t('title')}</h1>
          <div className="lang">
            <button className={lang === 'vi' ? 'on' : ''} onClick={() => setLang('vi')}>VI</button>
            <button className={lang === 'en' ? 'on' : ''} onClick={() => setLang('en')}>EN</button>
          </div>
        </div>
        <p className="subtitle">{t('subtitle')}</p>
      </header>

      <div className="pipeline">
        <div className="pl-step">
          <span className="pl-num">1</span>
          <div className="pl-body">
            <button className="btn primary" onClick={onSimulate} disabled={busy}>{t('step1')}</button>
            <small>{t('step1sub')}</small>
          </div>
        </div>
        <div className="pl-arrow">→</div>
        <div className="pl-count"><b>{raw}</b><span>{t('rawLogs')}</span></div>
        <div className="pl-arrow">→</div>
        <div className="pl-step">
          <span className="pl-num">2</span>
          <div className="pl-body">
            <button className="btn primary" onClick={onGroup} disabled={busy || raw === 0}>{t('step2')}</button>
            <small>{t('step2sub')}</small>
          </div>
        </div>
        <div className="pl-arrow">→</div>
        <div className="pl-count"><b>{summary?.total ?? 0}</b><span>{t('activitiesWord')}</span></div>
        <div className="pl-spacer" />
        <div className="pl-body">
          <button className="btn ghost" onClick={onGenerate} disabled={busy}>✨ {t('genDemo')}</button>
          <small>{t('genDemoSub')}</small>
        </div>
        <div className="pl-body">
          <button className="btn ghost danger" onClick={onAnomaly} disabled={busy}>⚠ {t('genAnomaly')}</button>
          <small>{t('genAnomalySub')}</small>
        </div>
      </div>
      {message && <div className="banner">{message}</div>}
      {error && <div className="banner error">✕ {error}</div>}

      {exceptions.length > 0 && (
        <button className="exc-alert" onClick={() => setShowExc(true)}>
          <span className="exc-alert-badge">{exceptions.length}</span>
          {t('excAlert')}
          <span className="exc-alert-cta">{t('excAlertCta')} →</span>
        </button>
      )}

      {summary && (
        <div className="stats">
          <Stat label={t('statRaw')} value={summary.rawLogs} />
          <Stat label={t('statActivities')} value={summary.total} />
          <Stat label={t('statPending')} value={summary.pending} accent="amber" />
          <Stat label={t('statConfirmed')} value={summary.confirmed} accent="green" />
          <Stat label={t('statOutstanding')} value={summary.outstanding} accent="red" />
        </div>
      )}

      {inventory && inventory.perUpn.length > 0 && (
        <>
          <h2 className="hl">{t('inventoryHeading')}</h2>
          <table className="inv">
            <thead>
              <tr><th>UPN</th><th>{t('invOnHand')}</th><th>{t('invOut')}</th></tr>
            </thead>
            <tbody>
              {inventory.perUpn.map((r) => (
                <tr key={r.upn}>
                  <td className="inv-upn">{r.upn}</td>
                  <td><b>{r.onHand}</b></td>
                  <td className={r.out > 0 ? 'inv-out' : ''}>{r.out}</td>
                </tr>
              ))}
              <tr className="inv-total">
                <td>{t('invTotal')}</td>
                <td><b>{inventory.total}</b></td>
                <td className={inventory.totalOut > 0 ? 'inv-out' : ''}>{inventory.totalOut}</td>
              </tr>
            </tbody>
          </table>
          <p className="hint">{t('invNote')}</p>
        </>
      )}

      {reconcile.some((e) => e.qty != null || e.scanned > 0) && (
        <>
          <h2 className="hl">{t('reconcileHeading')}</h2>
          <span className="hl-sub">{t('reconcileSub')}</span>
          <table className="inv devices">
            <thead>
              <tr>
                <th>{t('recRef')}</th><th>{t('devCategory')}</th><th>UPN</th>
                <th>{t('recExpected')}</th><th>{t('recScanned')}</th><th>{t('recStatus')}</th>
              </tr>
            </thead>
            <tbody>
              {reconcile.filter((e) => e.qty != null || e.scanned > 0).map((e) => (
                <tr key={e.id}>
                  <td className="dev-name">{e.ref}</td>
                  <td>{e.type}</td>
                  <td className="inv-upn">{e.upn}</td>
                  <td>{e.qty ?? '—'}</td>
                  <td>{e.scanned}</td>
                  <td>
                    {e.qtyStatus && (
                      <span className={`rec-badge ${e.qtyStatus.toLowerCase()}`}>
                        {e.qtyStatus === 'MATCH' ? `✓ ${t('recMatch')}`
                          : e.qtyStatus === 'SHORT' ? `⚠ ${t('recShort', { n: e.qty - e.scanned })}`
                          : `⚠ ${t('recOver', { n: e.scanned - e.qty })}`}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {(assetData.total > 0 || assetQuery || assetStatus) && (
        <>
          <div className="section-head">
            <h2>{t('devicesHeading')}</h2>
            <button className="btn ghost" onClick={() => setShowAssets((v) => !v)}>
              {showAssets ? t('hide') : t('show')} ({assetData.total})
            </button>
          </div>
          {showAssets && (
            <>
              <div className="dev-toolbar">
                <input
                  className="dev-search"
                  type="search"
                  placeholder={t('devSearch')}
                  value={assetQuery}
                  onChange={(e) => setAssetQuery(e.target.value)}
                />
                <select value={assetStatus} onChange={(e) => setAssetStatus(e.target.value)}>
                  <option value="">{t('devAll')}</option>
                  <option value="IN_WAREHOUSE">{t('devIn')}</option>
                  <option value="OUT">{t('devOut')}</option>
                </select>
              </div>
              {assetData.rows.length === 0 ? (
                <p className="empty">{t('devNoMatch')}</p>
              ) : (
                <table className="inv devices">
                  <thead>
                    <tr>
                      <th>{t('devCode')}</th><th>{t('devName')}</th><th>{t('devCategory')}</th>
                      <th>UPN</th><th>{t('devStatus')}</th><th>{t('devLast')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {assetData.rows.map((d) => (
                      <tr key={d.assetRef} className="dev-row" onClick={() => openAsset(d.assetRef)}>
                        <td className="inv-upn">{d.assetRef}</td>
                        <td className="dev-name">{d.name}</td>
                        <td>{d.category}</td>
                        <td className="inv-upn">{d.upn}</td>
                        <td>
                          <span className={`dev-badge ${d.status === 'OUT' ? 'out' : 'in'}`}>
                            {d.status === 'OUT' ? t('devOut') : t('devIn')}
                          </span>
                        </td>
                        <td className="dev-last">
                          {d.lastDirection ? `${d.lastDirection} · ${fmt(d.lastTs)}` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <Pager
                page={assetData.page}
                pageSize={assetData.pageSize}
                total={assetData.total}
                onPage={setAssetPage}
                t={t}
              />
            </>
          )}
        </>
      )}

      <div className="section-head">
        <h2 className="hl">{t('reviewHeading')}</h2>
        {mergeSel.size >= 2 && (
          <button className="btn primary" onClick={onMerge}>{t('mergeBtn', { n: mergeSel.size })}</button>
        )}
        {mergeSel.size === 1 && <span className="hint">{t('mergeHint')}</span>}
      </div>
      {activities.length === 0 && <p className="empty">{t('emptyMsg')}</p>}
      <div className="cards">
        {activities.map((a) => (
          <ActivityCard
            key={a.id}
            a={a}
            t={t}
            onConfirm={onConfirm}
            onReject={onReject}
            onSplit={onSplit}
            mergeChecked={mergeSel.has(a.id)}
            onToggleMerge={() => toggleMerge(a.id)}
            onOpenAsset={openAsset}
            onRegister={onRegisterTag}
            onSkipItem={onSkipItem}
          />
        ))}
      </div>

      {outstanding.length > 0 && (
        <>
          <h2 className="hl danger">{t('outstandingHeading')}</h2>
          <ul className="outstanding">
            {outstanding.map((o, i) => (
              <li key={i}>
                <b>{o.assetName}</b> — {t('outAt')} {fmt(o.outTs)} · <span className="gate-chip"> {o.gate}</span> · {o.upn}
              </li>
            ))}
          </ul>
        </>
      )}

      {assetDetail && (
        <AssetModal detail={assetDetail} t={t} onClose={() => setAssetDetail(null)} />
      )}

      {showExc && (
        <div className="modal-overlay" onClick={() => setShowExc(false)}>
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <h3>{t('exceptionHeading')} {exceptions.length > 0 && <span className="hl-count">{exceptions.length}</span>}</h3>
                <span className="hl-sub" style={{ padding: 0, margin: '4px 0 0' }}>{t('exceptionSub')}</span>
              </div>
              <button className="btn ghost" onClick={() => setShowExc(false)}>✕</button>
            </div>
            {exceptions.length === 0 ? (
              <p className="empty">✓ {t('excNone')}</p>
            ) : (
              <ul className="exceptions">
                {exceptions.map((e, i) => (
                  <ExceptionItem key={e.sig || i} e={e} t={t} onResolve={onResolveException} onRegister={onRegisterTag} />
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function AssetModal({ detail, t, onClose }) {
  const d = detail;
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        {d.loading ? (
          <p className="empty">…</p>
        ) : d.error ? (
          <p className="status bad">{d.error}</p>
        ) : (
          <>
            <div className="modal-head">
              <div>
                <h3>{d.name}</h3>
                <span className={`dev-badge ${d.status === 'OUT' ? 'out' : 'in'}`}>
                  {d.status === 'OUT' ? t('devOut') : t('devIn')}
                </span>
              </div>
              <button className="btn ghost" onClick={onClose}>✕</button>
            </div>
            <dl className="kv">
              <dt>{t('devCode')}</dt><dd>{d.assetRef}</dd>
              <dt>RFID Tag</dt><dd className="inv-upn">{d.rfidTag}</dd>
              <dt>{t('devCategory')}</dt><dd>{d.category}</dd>
              <dt>UPN</dt><dd className="inv-upn">{d.upn}{d.upnDesc ? ` — ${d.upnDesc}` : ''}</dd>
              <dt>{t('devActivity')}</dt>
              <dd>
                {d.currentActivity ? (
                  <>
                    <b>{d.currentActivity.type}</b>{' '}
                    {d.currentActivity.confirmed
                      ? <span className="tag-ok">✓ {t('confirmedAs')}</span>
                      : <span className="tag-pending">{t('statPending')}</span>}
                    <span className="hint"> · {d.currentActivity.date}</span>
                  </>
                ) : <span className="hint">—</span>}
              </dd>
            </dl>
            <h4 className="modal-sub">{t('devHistory')} ({d.movements.length})</h4>
            {d.movements.length === 0 ? (
              <p className="empty">{t('devNoHistory')}</p>
            ) : (
              <ul className="timeline">
                {d.movements.map((m, i) => (
                  <li key={i} className={`tl ${m.direction.toLowerCase()}`}>
                    <span className="tl-dir">{m.direction}</span>
                    <span className={`tl-delta ${m.delta > 0 ? 'plus' : 'minus'}`}>
                      {m.delta > 0 ? '+1' : '−1'}
                    </span>
                    <span className="tl-gate"> {m.gate}</span>
                    <span className="tl-ts">{new Date(m.ts).toLocaleString()}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function ExceptionItem({ e, t, onResolve, onRegister }) {
  const [reg, setReg] = useState(false);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('IT');
  const [upn, setUpn] = useState(e.upn || '');
  const isUnknown = e.type === 'UNKNOWN_TAG';

  function submitRegister() {
    onRegister({ rfidTag: e.rfidTag, name: name || e.rfidTag, category, upn: upn || null, sig: e.sig });
    setReg(false);
  }

  return (
    <li className={`exc exc-${e.type.toLowerCase()}`}>
      <span className="exc-type">{t('exc_' + e.type)}</span>
      <span className="exc-body">
        <b>{e.assetName}</b>{e.assetRef ? ` (${e.assetRef})` : ''} · {e.detail}
        <span className="exc-meta"> {e.gate} · {fmt(e.ts)}{e.upn ? ` · ${e.upn}` : ''}</span>
        {reg && (
          <span className="exc-form">
            <input placeholder={t('regName')} value={name} onChange={(ev) => setName(ev.target.value)} />
            <select value={category} onChange={(ev) => setCategory(ev.target.value)}>
              {['Camera', 'Lighting', 'Audio', 'Accessory', 'IT'].map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <input placeholder="UPN" value={upn} onChange={(ev) => setUpn(ev.target.value)} />
            <button className="btn primary" onClick={submitRegister}>{t('regSave')}</button>
            <button className="btn ghost" onClick={() => setReg(false)}>{t('cancel')}</button>
          </span>
        )}
      </span>
      <span className="exc-actions">
        {isUnknown && !reg && (
          <button className="btn ghost" onClick={() => setReg(true)}>{t('regTag')}</button>
        )}
        <button className="btn ghost" onClick={() => onResolve(e.sig)}>✓ {t('excResolve')}</button>
      </span>
    </li>
  );
}

function ActivityCard({ a, t, onConfirm, onReject, onSplit, mergeChecked, onToggleMerge, onOpenAsset, onRegister, onSkipItem }) {
  const [type, setType] = useState(a.typeConfirmed || a.typeSuggested);
  const [splitMode, setSplitMode] = useState(false);
  const [picked, setPicked] = useState(() => new Set());
  const confirmed = a.status === 'CONFIRMED';
  const rejected = a.status === 'REJECTED';
  const pct = Math.round((a.confidence || 0) * 100);
  const conf = pct >= 90 ? 'high' : pct >= 75 ? 'mid' : 'low';
  const canSplit = a.items.length > 1;
  const unknownCount = a.items.filter((it) => it.category === 'Unknown').length;
  const hasUnknown = unknownCount > 0;

  function togglePick(assetId) {
    setPicked((prev) => {
      const next = new Set(prev);
      next.has(assetId) ? next.delete(assetId) : next.add(assetId);
      return next;
    });
  }
  function doSplit() {
    onSplit(a.id, [...picked]);
    setSplitMode(false);
    setPicked(new Set());
  }

  return (
    <div className={`card ${confirmed ? 'is-confirmed' : ''} ${rejected ? 'is-rejected' : ''} ${mergeChecked ? 'is-merge' : ''} ${hasUnknown && !confirmed && !rejected ? 'has-unknown' : ''}`}>
      <div className="card-head">
        <div className="card-head-left">
          {!confirmed && !rejected && (
            <input type="checkbox" title="merge" checked={mergeChecked} onChange={onToggleMerge} />
          )}
          <select value={type} onChange={(e) => setType(e.target.value)} disabled={confirmed || rejected}>
            {ACTIVITY_TYPES.map((ty) => (
              <option key={ty} value={ty}>{ty}</option>
            ))}
          </select>
          <span className={`badge ${conf}`}>{pct}%</span>
          {a.typeSource === 'EVENT' ? (
            <span className="src src-event" title={a.linkedEventId || ''}>{t('fromEvent', { ref: a.linkedEventRef || a.linkedEventId })}</span>
          ) : (
            <span className="src src-rule">{t('ruleBased')}</span>
          )}
        </div>
      </div>

      <div className="gate-bar">
        <span className="gate-out"> {t('outGate')}: <b>{a.gate}</b></span>
        <span className="card-meta">{a.upn} · {a.activityDate}</span>
      </div>

      {hasUnknown && !confirmed && !rejected && (
        <div className="unknown-warn">⚠ {t('unknownWarn', { n: unknownCount })}</div>
      )}

      <ul className="items">
        {a.items.map((it, i) => {
          const unknown = it.category === 'Unknown';
          return (
            <li key={i} className={unknown ? 'item-unknown' : ''}>
              <label className="item-label">
                {splitMode && !unknown && (
                  <input type="checkbox" checked={picked.has(it.assetId)} onChange={() => togglePick(it.assetId)} />
                )}
                {unknown ? (
                  <span className="asset-unknown">⚠ {it.assetName} <em>({t('exc_UNKNOWN_TAG')})</em></span>
                ) : (
                  <button type="button" className="asset-link" onClick={() => onOpenAsset(it.assetId)}>
                    {it.assetName} <em>({it.category})</em>
                  </button>
                )}
              </label>
              <span className="item-right">
                {unknown && !confirmed && !rejected ? (
                  <UnknownActions it={it} t={t} onRegister={onRegister} onSkip={() => onSkipItem(a.id, it.assetName)} />
                ) : (
                  <>
                    {it.outGate && <span className="gate-tag">{it.outGate}</span>}
                    <span className={`pill ${it.pairStatus === 'OPEN' ? 'open' : ''}`}>
                      {it.durationMin != null ? `${it.durationMin} ${t('minutes')}` : (it.pairStatus === 'OPEN' ? t('notReturned') : it.pairStatus)}
                    </span>
                  </>
                )}
              </span>
            </li>
          );
        })}
      </ul>

      <div className="card-actions">
        {confirmed ? (
          <span className="status ok">✓ {t('confirmedAs')}: {a.typeConfirmed}</span>
        ) : rejected ? (
          <span className="status bad">✕ {t('rejected')}</span>
        ) : splitMode ? (
          <>
            <button className="btn primary" disabled={picked.size === 0} onClick={doSplit}>{t('splitN', { n: picked.size })}</button>
            <button className="btn ghost" onClick={() => { setSplitMode(false); setPicked(new Set()); }}>{t('cancel')}</button>
          </>
        ) : (
          <>
            <button
              className="btn primary"
              disabled={hasUnknown}
              title={hasUnknown ? t('unknownBlock') : ''}
              onClick={() => onConfirm(a.id, type)}
            >
              {t('confirm')}
            </button>
            <button className="btn ghost" onClick={() => onReject(a.id)}>{t('reject')}</button>
            {canSplit && !hasUnknown && <button className="btn ghost" onClick={() => setSplitMode(true)}>{t('split')}</button>}
          </>
        )}
      </div>
    </div>
  );
}

function UnknownActions({ it, t, onRegister, onSkip }) {
  const [reg, setReg] = useState(false);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('IT');
  const [upn, setUpn] = useState('');
  function submit() {
    onRegister({ rfidTag: it.assetName, name: name || it.assetName, category, upn: upn || null });
  }
  if (reg) {
    return (
      <span className="exc-form">
        <input placeholder={t('regName')} value={name} onChange={(e) => setName(e.target.value)} />
        <select value={category} onChange={(e) => setCategory(e.target.value)}>
          {['Camera', 'Lighting', 'Audio', 'Accessory', 'IT'].map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <input placeholder="UPN" value={upn} onChange={(e) => setUpn(e.target.value)} />
        <button className="btn primary" onClick={submit}>{t('regSave')}</button>
        <button className="btn ghost" onClick={() => setReg(false)}>{t('cancel')}</button>
      </span>
    );
  }
  return (
    <span className="item-right">
      <button className="btn ghost" onClick={() => setReg(true)}>{t('regTag')}</button>
      <button className="btn ghost" onClick={onSkip}>{t('skip')}</button>
    </span>
  );
}

function Pager({ page, pageSize, total, onPage, t }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  return (
    <div className="pager">
      <span className="hint">{t('pagerRange', { from, to, total })}</span>
      <div className="pager-btns">
        <button className="btn ghost" disabled={page <= 1} onClick={() => onPage(page - 1)}>‹ {t('prev')}</button>
        <span className="pager-cur">{page} / {pages}</span>
        <button className="btn ghost" disabled={page >= pages} onClick={() => onPage(page + 1)}>{t('next')} ›</button>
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
