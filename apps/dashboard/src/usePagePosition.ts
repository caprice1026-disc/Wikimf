import { useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

type ReadingPosition = { top: number; articleLink?: string };

// The list may arrive after the article route has already unmounted.
// Keep its position and the precise session link, including on browser Back.
export function usePagePosition() {
  const location = useLocation();
  const navigation = useNavigationType();
  const positions = useRef(new Map<string, ReadingPosition>());
  const previousPage = useRef('');

  useLayoutEffect(() => {
    const main = document.getElementById('main-content')!;
    const key = location.pathname + location.search;
    const returning = navigation === 'POP' || location.state?.restoreScroll;
    const saved = returning ? positions.current.get(key) : undefined;
    const anchor = document.getElementById(location.hash.slice(1));
    const changedPage = previousPage.current !== location.pathname;
    previousPage.current = location.pathname;
    if (changedPage || anchor) (anchor ?? main).focus({ preventScroll: true });

    let restoring = !!saved;
    // A single result can replace the skeleton without resizing the main area.
    const updates = new MutationObserver(restore);
    function cancel() {
      restoring = false;
      updates.disconnect();
    }
    function restore() {
      if (!saved) return;
      window.scrollTo({ top: saved.top });
      const link = saved.articleLink && document.getElementById(saved.articleLink);
      if (link) {
        link.focus({ preventScroll: true });
        // A reopened filter can move the old row behind either fixed bar.
        const bounds = link.getBoundingClientRect();
        const top = document.querySelector('.app-bar')?.getBoundingClientRect().bottom ?? 0;
        const nav = document.querySelector('.mobile-nav')?.getBoundingClientRect();
        if (bounds.top < top || bounds.bottom > (nav?.height ? nav.top : innerHeight)) {
          link.scrollIntoView({ block: 'center' });
        }
      }
      if (
        (link || !saved.articleLink) &&
        document.documentElement.scrollHeight - innerHeight >= saved.top
      )
        cancel();
      else if (!main.querySelector('.skeleton-list')) cancel();
    }
    if (saved) {
      updates.observe(main, { childList: true, subtree: true });
      restore();
    } else if (anchor) {
      anchor.scrollIntoView({ block: 'start' });
    } else {
      window.scrollTo({ top: 0 });
    }

    // Save before navigation even when the last scroll event has yet to run.
    function save(event: Event) {
      if (restoring || window.location.pathname + window.location.search !== key) return;
      const link = event.target instanceof Element ? event.target.closest('a.article-title') : null;
      positions.current.set(key, { top: window.scrollY, articleLink: link?.id });
    }
    window.addEventListener('scroll', save, { passive: true });
    document.addEventListener('click', save, true);
    window.addEventListener('keydown', cancel);
    window.addEventListener('pointerdown', cancel);
    window.addEventListener('wheel', cancel, { passive: true });
    window.addEventListener('touchstart', cancel, { passive: true });
    return () => {
      cancel();
      window.removeEventListener('scroll', save);
      document.removeEventListener('click', save, true);
      window.removeEventListener('keydown', cancel);
      window.removeEventListener('pointerdown', cancel);
      window.removeEventListener('wheel', cancel);
      window.removeEventListener('touchstart', cancel);
    };
  }, [location, navigation]);
}
