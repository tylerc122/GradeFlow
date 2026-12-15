export function LogoMark({ size = 36 }) {
  return <img src="/favicon.svg" width={size} height={size} alt="" />;
}

export default function Logo() {
  return <span className="logo"><LogoMark />GradeFlow</span>;
}
