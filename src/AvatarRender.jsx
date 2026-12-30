import { useEffect, useState } from 'react';
import { getRenderUrl, getSkinUrl, normalize3x } from './utils';

function AvatarLayer({ url, zIndex, isBadge }) {
  const [st, setSt] = useState({ ok: false, w: 0, h: 0 });

  useEffect(() => {
    if (!url) return;
    const img   = new Image();
    img.onload  = () => setSt({ ok: true, w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => setSt({ ok: false, w: 0, h: 0 });
    img.src     = url;
    return () => { img.onload = null; img.onerror = null; };
  }, [url]);

  if (!st.ok || st.w === 0) return null;

  const normW = normalize3x(st.w);
  const normH = normalize3x(st.h);

  if (isBadge) {
    return (
      <div style={{
        position: 'absolute', right: '4%', bottom: '3%',
        width: '28%', zIndex, pointerEvents: 'none',
      }}>
        <img src={url} alt="" style={{ width: '100%', display: 'block' }} draggable={false} />
      </div>
    );
  }

  const wPct = (normW / 750) * 100;
  const pt   = (normH / normW) * 100;

  return (
    <div style={{
      position: 'absolute',
      bottom: 0,
      left: '50%',
      transform: 'translateX(-50%)',
      width: `${wPct}%`,
      zIndex,
      pointerEvents: 'none',
    }}>
      <div style={{ position: 'relative', paddingTop: `${pt}%`, height: 0 }}>
        <img src={url} alt="" draggable={false}
          style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', display: 'block' }}
        />
      </div>
    </div>
  );
}

/**
 * Katman sırası (alttan üste):
 * 01 BACK
 * 02 BODY SKIN
 * 03 SHIRT
 * 04 HEAD SKIN
 * 05 MOUTH SKIN (mouth item yoksa)
 * 06 EYES
 * 07 MOUTH ITEM
 * 08 HAIR
 * 09 GLASSES  ← saçın üstünde
 * 10 MASK
 * 11 HAT
 * 12 FRONT
 * 13 GRAVESTONE
 * 14 BADGE
 */
export default function AvatarRender({
  equippedItems = {},
  slugMap       = {},
  size          = 140,
  className     = '',
  onlyGrave     = false,
}) {
  const {
    bodyPaintSlug        = 'skin-2',
    avatarClothesBodyId,
    avatarLegsId,
    avatarEyesId,
    avatarHairId,
    avatarHatId,
    avatarGlassesId,
    avatarFrontId,
    avatarBackId,
    avatarMaskId,
    avatarMouthId,
    gravestoneId,
    badgeId,
  } = equippedItems;

  const itemUrl = (id) => id ? getRenderUrl(slugMap[id] ?? id) : null;

  if (onlyGrave) {
    const graveUrl = itemUrl(gravestoneId);
    return (
      <div className={className} style={{
        position: 'relative', width: size, height: Math.round(size * (4 / 3)), flexShrink: 0,
      }}>
        {graveUrl
          ? <AvatarLayer key={graveUrl} url={graveUrl} zIndex={1} />
          : (
            <div style={{
              position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column',
              alignItems: 'center', justifyContent: 'center', gap: 6,
            }}>
              <span style={{ fontSize: 28, opacity: 0.2 }}>🪦</span>
              <span style={{ fontSize: 10, color: '#475569' }}>Seçilmedi</span>
            </div>
          )
        }
      </div>
    );
  }

  const showSkinMouth = !avatarMouthId;

  const layers = [
    { url: itemUrl(avatarBackId),                  zi: 1  },
    { url: getSkinUrl('body', bodyPaintSlug),      zi: 2  },
    { url: itemUrl(avatarLegsId),                   zi: 2  },
    { url: itemUrl(avatarClothesBodyId),            zi: 3  },
    { url: getSkinUrl('head', bodyPaintSlug),      zi: 4  },
    showSkinMouth
      ? { url: getSkinUrl('mouth', bodyPaintSlug), zi: 5  }
      : null,
    { url: itemUrl(avatarEyesId),                   zi: 6  },
    { url: itemUrl(avatarMouthId),                  zi: 7  },
    { url: itemUrl(avatarHairId),                   zi: 8  },
    { url: itemUrl(avatarMaskId),                   zi: 9  },
    { url: itemUrl(avatarGlassesId),                zi: 10 }, // gözlük maskenin önünde
    { url: itemUrl(avatarHatId),                    zi: 11 },
    { url: itemUrl(avatarFrontId),                  zi: 12 },
    { url: itemUrl(gravestoneId),                   zi: 13 },
  ].filter(Boolean);

  const badgeUrl = itemUrl(badgeId);

  return (
    <div className={className} style={{
      position: 'relative',
      width: size,
      height: Math.round(size * (4 / 3)),
      flexShrink: 0,
      overflow: 'visible',
    }}>
      {layers.map((l, i) =>
        l.url ? <AvatarLayer key={`${i}__${l.url}`} url={l.url} zIndex={l.zi} /> : null
      )}
      {badgeUrl && <AvatarLayer key={`badge__${badgeUrl}`} url={badgeUrl} zIndex={14} isBadge />}
    </div>
  );
}