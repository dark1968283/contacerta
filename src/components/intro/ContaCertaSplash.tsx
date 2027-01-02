import styles from './ContaCertaSplash.module.css';

// Decorative installed-app intro. No visible controls; interaction can interrupt for safety.
export default function ContaCertaSplash() {
  return (
    <div data-ca-intro-overlay="" className={styles.root} aria-hidden="true">
      <span className={styles.composition} aria-hidden="true">
        <span className={styles['mark-space']}>
          <span className={styles.ripple} />
          <span className={styles['logo-main']} />
          <span className={styles.glass}>
            <span className={styles['glass-logo']} />
            <span className={`${styles['rim-ghost']} ${styles['edge-left']}`} />
            <span className={`${styles['rim-ghost']} ${styles['edge-right']}`} />
            <span className={styles['inner-rim']} />
            <span className={styles.sweep} />
          </span>
        </span>
        <span className={styles.lockup}>
          <span className={styles.wordmark}>Conta<span>Certa</span></span>
          <span className={styles.tagline}>O seu negócio. Sob controlo.</span>
        </span>
      </span>
    </div>
  );
}
