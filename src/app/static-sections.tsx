import { config } from "@/lib/config";
import { AVAILABILITY_NOTE } from "@/lib/messages";
import {
  PLAYGROUND_CAPACITY_SENTENCE,
  PLAYGROUND_LIMIT_TITLE,
  PLAYGROUND_MAX_SPEAKERS,
  PLAYGROUND_OVERLAP_SENTENCE,
  PLAYGROUND_TALK_WITH,
} from "@/lib/speakers";
import styles from "./page.module.css";

// The page's static sections. They never change after mount, so they are
// server components and their copy stays out of the client bundle (#151).

export function HowItWorks() {
  return (
    <section className={styles.howItWorks} aria-labelledby="how-it-works-title">
      <h2 id="how-it-works-title">How it works</h2>
      <p>
        Sign in, allow microphone access, {PLAYGROUND_TALK_WITH}, then finish
        the session to keep the transcript.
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
      <h2 id="speaker-limit-title">{PLAYGROUND_LIMIT_TITLE}</h2>
      <p>
        {PLAYGROUND_CAPACITY_SENTENCE} {PLAYGROUND_OVERLAP_SENTENCE}
      </p>
      {PLAYGROUND_MAX_SPEAKERS < 4 ? (
        <p>Four-speaker sessions are coming as a paid upgrade.</p>
      ) : null}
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
