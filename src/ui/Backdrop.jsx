import { AnimatePresence, motion } from 'framer-motion';
import { Generated } from './GameArt.jsx';

// Fond plein écran : l'image du jeu choisi, en fondu enchaîné quand on change de jeu.
export function Backdrop({ game, dim }) {
  // dim : valeur animée de 0 (image nette) à 1 (floutée et assombrie), suit le défilement.
  const src = game ? game.art.wallpaper || game.art.hero || game.art.cover : null;
  // Même jeu sur une autre boutique : pas de changement d'image.
  const id = game ? `${game.title || game.key}|${src ? 'img' : 'gen'}` : 'none';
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
      <motion.div className="backdrop-dim" style={{ opacity: dim }} />
      <div className="backdrop-glow" />
    </div>
  );
}
