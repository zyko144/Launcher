import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion, useScroll, useTransform, useMotionValueEvent, animate } from 'framer-motion';
import { Home } from './Home.jsx';
import { Library } from './Library.jsx';
import { Icon } from '../ui/Icons.jsx';

// Accueil et Bibliothèque sur une seule page : en faisant défiler, le jeu en grand s'efface
// (fondu + flou + léger glissement) et le fond se floute jusqu'à la bibliothèque.
export function Feed({ section, onSection, scrollReq, dim, saveScroll, initialScroll, homeProps, libraryProps }) {
  const ref = useRef(null);
  const [vh, setVh] = useState(window.innerHeight);
  const last = useRef(section);
  const { scrollY } = useScroll({ container: ref });
  const p = useTransform(scrollY, [0, vh * 0.7], [0, 1], { clamp: true });
  const heroOpacity = useTransform(p, [0, 0.55], [1, 0]);
  const heroY = useTransform(p, [0, 1], [0, -110]);
  const heroScale = useTransform(p, [0, 1], [1, 0.96]);
  const heroBlur = useTransform(p, (v) => `blur(${(v * 12).toFixed(1)}px)`);

  useEffect(() => {
    const h = () => setVh(window.innerHeight);
    window.addEventListener('resize', h);
    return () => window.removeEventListener('resize', h);
  }, []);

  useMotionValueEvent(p, 'change', (v) => {
    dim.set(v);
    const s = v > 0.5 ? 'library' : 'home';
    if (s !== last.current) { last.current = s; onSection(s); }
  });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.scrollTop = initialScroll != null ? initialScroll : section === 'library' ? window.innerHeight : 0;
    dim.set(Math.min(1, el.scrollTop / (window.innerHeight * 0.7)));
    return () => saveScroll(el.scrollTop);
  }, []);

  // Un seul geste de molette = un seul passage Accueil ↔ Bibliothèque, animé, sans rebond.
  const anim = useRef(null);
  const lockUntil = useRef(0);
  const glide = (to) => {
    const el = ref.current;
    if (!el) return;
    if (anim.current) anim.current.stop();
    lockUntil.current = Date.now() + 1100;
    anim.current = animate(el.scrollTop, to, { duration: 0.85, ease: [0.22, 1, 0.36, 1], onUpdate: (v) => { el.scrollTop = v; } });
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e) => {
      const top = el.scrollTop;
      const h = window.innerHeight;
      const inHero = top < h - 4;
      const atLibTop = top >= h - 4 && top <= h + 4;
      // En remontant la bibliothèque, on s'arrête d'abord en haut de la bibliothèque.
      if (top > h + 4 && top + e.deltaY < h) { e.preventDefault(); el.scrollTop = h; lockUntil.current = Date.now() + 500; return; }
      if (inHero || (atLibTop && e.deltaY < 0)) {
        e.preventDefault();
        if (Date.now() < lockUntil.current || Math.abs(e.deltaY) < 4) return;
        glide(e.deltaY > 0 ? h : 0);
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => {
    if (!scrollReq || !ref.current) return;
    glide(scrollReq.to === 'library' ? window.innerHeight : 0);
  }, [scrollReq]);

  return (
    <div className="feed" ref={ref}>
      <motion.section className="feed-hero" style={{ opacity: heroOpacity, y: heroY, scale: heroScale, filter: heroBlur }}>
        <Home {...homeProps} active={section === 'home'} />
        <button className="scroll-hint" onClick={() => glide(window.innerHeight)}>
          <Icon name="down" size={15} />Bibliothèque
        </button>
      </motion.section>
      <section className="feed-lib">
        <Library {...libraryProps} embedded />
      </section>
    </div>
  );
}
