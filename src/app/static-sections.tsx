import { config } from "@/lib/config";
import { AVAILABILITY_NOTE } from "@/lib/messages";
import styles from "./page.module.css";

// The page's static sections. They never change after mount, so they are
// server components and their copy stays out of the client bundle (#151).

export function HowItWorks() {
  return (
    <section className={styles.howItWorks} aria-labelledby="how-it-works-title">
      <h2 id="how-it-works-title">How it works</h2>
      <p>
        Sign in, allow microphone access, talk with one other person, then
        finish the session to keep the transcript.
      </p>
      <p>{AVAILABILITY_NOTE}</p>
    </section>
  );
}

export function SpeakerLimitNotice() {
  return (
    <section
      className={styles.speakerLimit}
      aria-labelledby="speaker-limit-title"
    >
      <h2 id="speaker-limit-title">Two-speaker playground</h2>
      <p>
        This playground handles up to 2 speakers per session. When more people
        are talking, SpeechRelay separates two voices; extra voices are not
        given their own track.
      </p>
      <p>Four-speaker sessions are coming as a paid upgrade.</p>
      {config.apiWaitlistUrl ? (
        <p>
          <a className={styles.secondary} href={config.apiWaitlistUrl}>
            Join the API waitlist
          </a>
        </p>
      ) : null}
    </section>
  );
}
