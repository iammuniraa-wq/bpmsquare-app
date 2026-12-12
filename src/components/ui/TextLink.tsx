import Link from "next/link";

/**
 * A link that looks like one: link colour (AA on white), weight 600, underline on hover and focus, a visible focus
 * ring (`.bpm-link`, globals.css). Use it wherever a name or a word in a table, fact or sentence leads somewhere.
 * `inline` underlines it always, for a link inside running text.
 */
export default function TextLink({
  href, children, inline = false, className, ...rest
}: Omit<React.ComponentProps<typeof Link>, "className"> & { inline?: boolean; className?: string }) {
  const cls = ["bpm-link", inline ? "bpm-link-inline" : "", className ?? ""].filter(Boolean).join(" ");
  return <Link href={href} className={cls} {...rest}>{children}</Link>;
}
