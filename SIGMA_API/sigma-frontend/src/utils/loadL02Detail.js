import { useEffect, useState } from 'react';

let loadPromise = null;

/**
 * 인천(L02) 방위각 정적 데이터(697KB)를 필요 시점에만 1회 지연 로드
 */
export function ensureL02DetailLoaded() {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (Array.isArray(window.L02_DETAIL_DATA) && window.L02_DETAIL_DATA.length > 0) {
    return Promise.resolve(true);
  }
  if (loadPromise) return loadPromise;

  loadPromise = new Promise((resolve) => {
    const existing = document.querySelector('script[data-sigma-l02-detail]');
    if (existing) {
      existing.addEventListener('load', () => resolve(true), { once: true });
      existing.addEventListener('error', () => resolve(false), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = `${import.meta.env.BASE_URL}L02_crossDetailInfo.js?v=2`;
    script.async = true;
    script.dataset.sigmaL02Detail = 'true';
    script.onload = () => {
      window.dispatchEvent(new CustomEvent('sigma:l02-detail-loaded'));
      resolve(true);
    };
    script.onerror = () => {
      loadPromise = null;
      resolve(false);
    };
    document.body.appendChild(script);
  });

  return loadPromise;
}

export function useL02DetailReady(regionCode) {
  const isL02 = regionCode === 'L02';
  const [ready, setReady] = useState(
    () => typeof window !== 'undefined' && Array.isArray(window.L02_DETAIL_DATA) && window.L02_DETAIL_DATA.length > 0
  );

  useEffect(() => {
    if (!isL02) return;
    if (Array.isArray(window.L02_DETAIL_DATA) && window.L02_DETAIL_DATA.length > 0) {
      setReady(true);
      return;
    }
    let active = true;
    ensureL02DetailLoaded().then((ok) => {
      if (active && ok) setReady(true);
    });
    return () => {
      active = false;
    };
  }, [isL02]);

  return isL02 ? ready : false;
}
