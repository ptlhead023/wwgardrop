import AvatarRender from './AvatarRender';

/** Mezar bölmesi açıkken karakter yumuşakça kaybolur, mezar taşı belirir. */
export default function GraveSwap({ equippedItems, slugMap, size, grave }) {
  const ease = 'opacity .45s ease, transform .45s ease';
  return (
    <div style={{ position: 'relative', width: size, height: Math.round(size * (4 / 3)), flexShrink: 0 }}>
      <div style={{ position: 'absolute', inset: 0, transition: ease, opacity: grave ? 0 : 1, transform: grave ? 'translateY(-18px) scale(.92)' : 'none' }}>
        <AvatarRender equippedItems={equippedItems} slugMap={slugMap} size={size} />
      </div>
      <div style={{ position: 'absolute', inset: 0, transition: ease, opacity: grave ? 1 : 0, transform: grave ? 'none' : 'translateY(28px) scale(.9)', pointerEvents: 'none' }}>
        <AvatarRender equippedItems={equippedItems} slugMap={slugMap} size={size} onlyGrave />
      </div>
    </div>
  );
}
