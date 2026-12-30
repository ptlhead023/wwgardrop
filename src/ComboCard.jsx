import AvatarRender from './AvatarRender';
import { applySet } from './utils';

export function ComboPreview({ items, equipped, slugMap, size = 72 }) {
  return (
    <div style={{ height: size * 1.38, display: 'flex', justifyContent: 'center', alignItems: 'flex-end', overflow: 'hidden' }}>
      <AvatarRender equippedItems={{ ...applySet(equipped, items), gravestoneId: null, badgeId: null }} slugMap={slugMap} size={size} />
    </div>
  );
}

export function Heart({ on, onClick }) {
  return (
    <button type="button" className={`cb-heart${on ? ' on' : ''}`} onClick={onClick} aria-pressed={on} title={on ? 'Favorilerden çıkar' : 'Favorile'}>
      {on ? '❤️' : '🤍'}
    </button>
  );
}
