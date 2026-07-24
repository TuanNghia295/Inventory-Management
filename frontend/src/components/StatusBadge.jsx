import React from 'react';

// IN_WAREHOUSE / OUT badge for an asset.
export default function StatusBadge({ status, t }) {
  const out = status === 'OUT';
  return <span className={`dev-badge ${out ? 'out' : 'in'}`}>{out ? t('devOut') : t('devIn')}</span>;
}
