import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion, useScroll, useTransform, useMotionValueEvent } from 'framer-motion';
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

  useEffect(() => {
    if (!scrollReq || !ref.current) return;
    ref.current.scrollTo({ top: scrollReq.to === 'library' ? vh : 0, behavior: 'smooth' });
  }, [scrollReq]);

  return (
    <div className="feed" ref={ref}>
      <motion.section className="feed-hero" style={{ opacity: heroOpacity, y: heroY, scale: heroScale, filter: heroBlur }}>
        <Home {...homeProps} active={section === 'home'} />
        <button className="scroll-hint" onClick={() => ref.current.scrollTo({ top: vh, behavior: 'smooth' })}>
          <Icon name="down" size={15} />Bibliothèque
        </button>
      </motion.section>
      <section className="feed-lib">
        <Library {...libraryProps} embedded />
      </section>
    </div>
  );
}
