import styles from './ContaCertaSplash.module.css';

// The page renders underneath immediately. The decorative animation needs no hydration.
export default function ContaCertaSplash() {
  return (
    <div className={styles.root} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className={styles.logo} src="/images/intro-logo.webp" alt="" width={500} height={500} decoding="async" fetchPriority="high" />
    </div>
  );
}
