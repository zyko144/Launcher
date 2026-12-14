import { AnimatePresence, motion } from 'framer-motion';
import { Generated } from './GameArt.jsx';

// Fond plein écran : l'image du jeu choisi, en fondu enchaîné quand on change de jeu.
export function Backdrop({ game, dim }) {
  const src = game ? game.art.hero || game.art.cover : null;
  const id = game ? `${game.key}|${src || 'gen'}` : 'none';
  return (
    <div className="backdrop">
      <AnimatePresence initial={false}>
        <motion.div
          key={id}
          className={`backdrop-layer ${src ? '' : 'generated'}`}
          style={src ? { backgroundImage: `url("${src}")` } : undefined}
          initial={{ opacity: 0, scale: 1.06 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0 }}
          transition={{ opacity: { duration: 0.9, ease: [0.22, 1, 0.36, 1] }, scale: { duration: 9, ease: 'easeOut' } }}
        >
          {!src && game && <Generated game={game} kind="bare" />}
        </motion.div>
      </AnimatePresence>
      <div className="backdrop-shade" />
      <AnimatePresence>
        {dim && <motion.div key="dim" className="backdrop-dim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.5 }} />}
      </AnimatePresence>
      <div className="backdrop-glow" />
    </div>
  );
}
