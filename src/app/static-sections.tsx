import { config } from "@/lib/config";
import { AVAILABILITY_NOTE } from "@/lib/messages";
import {
  PLAYGROUND_LIMIT_TITLE,
  PLAYGROUND_MAX_SPEAKERS,
  PLAYGROUND_OTHERS,
  PLAYGROUND_SIMULTANEOUS_SPEAKERS,
} from "@/lib/speakers";
import styles from "./page.module.css";

// The page's static sections. They never change after mount, so they are
// server components and their copy stays out of the client bundle (#151).

export function HowItWorks() {
  return (
    <section className={styles.howItWorks} aria-labelledby="how-it-works-title">
      <h2 id="how-it-works-title">How it works</h2>
      <p>
        Sign in, allow microphone access, talk with {PLAYGROUND_OTHERS}, then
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
      <h2 id="speaker-limit-title">{PLAYGROUND_LIMIT_TITLE}</h2>
      <p>
        This playground handles up to {PLAYGROUND_MAX_SPEAKERS} speakers per
        session. When more than {PLAYGROUND_SIMULTANEOUS_SPEAKERS} people talk
        at the same moment, SpeechRelay separates{" "}
        {PLAYGROUND_SIMULTANEOUS_SPEAKERS} voices; extra voices are not given
        their own track.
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
