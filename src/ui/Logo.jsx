import pulseP from '../assets/pulse-p.png';

// Logo de Pulse : le « P » officiel (blanc, fond transparent).
export function LogoMark({ size = 28, color }) {
  return <img src={pulseP} width={size} height={size} alt="Pulse" draggable={false} style={{ display: 'block', filter: color && color !== '#fff' ? 'invert(1)' : undefined }} />;
}
