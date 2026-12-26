// Logo de CM'S F2 (versión blanca: va siempre sobre fondo oscuro).
export default function Logo({ full = false }) {
  return <img src={full ? '/logo-cmsf2.webp' : '/logo-cmsf2-mark.webp'} alt="CM'S F2" />;
}
