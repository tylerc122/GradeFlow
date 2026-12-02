import { forwardRef } from "react";
import { Link } from "react-router";

/** variant: primary | secondary | ghost | danger | accent;  size: sm | md | lg */
const Button = forwardRef(function Button(
  { variant = "secondary", size = "md", loading = false, icon: Icon, iconRight: IconRight, to, className = "", children, disabled, ...rest },
  ref
) {
  const cls = ["btn", `btn-${variant}`, size !== "md" && `btn-${size}`, className].filter(Boolean).join(" ");
  const inner = (
    <>
      {loading ? <span className="btn-spinner" aria-hidden /> : Icon ? <Icon aria-hidden /> : null}
      {children}
      {IconRight && !loading ? <IconRight aria-hidden /> : null}
    </>
  );
  if (to) {
    return (
      <Link ref={ref} to={to} className={cls} viewTransition {...rest}>
        {inner}
      </Link>
    );
  }
  return (
    <button ref={ref} type="button" className={cls} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {inner}
    </button>
  );
});

export default Button;
