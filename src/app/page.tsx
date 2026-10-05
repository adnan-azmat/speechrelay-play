import Playground from "./playground";
import { SignInToStart } from "./header-account";
import { HowItWorks, SpeakerLimitNotice } from "./static-sections";
import { HOW_IT_WORKS_AUDIO, LANGUAGE_NOTE } from "@/lib/messages";
import { PLAYGROUND_CAPACITY_SENTENCE } from "@/lib/speakers";
import { RecordedTranscriptReplay } from "@/design/transcript-replay";
import styles from "./page.module.css";

// The server shell: everything that never changes after mount is rendered
// here, so the client bundle carries only the interactive session island
// (#151).
export default function Page() {
  return (
    <div className={styles.main}>
      <section className={styles.card}>
        <h1>Hear the conversation take shape.</h1>
        <p className={styles.intro}>
          Follow who said what as the transcript appears. Words settle a moment
          behind the speaker while the session separates voices. {LANGUAGE_NOTE}
        </p>
        <SignInToStart className={styles.preflight} />
        <p className={styles.preflight}>
          {PLAYGROUND_CAPACITY_SENTENCE} {HOW_IT_WORKS_AUDIO}
        </p>
        <Playground
          example={
            // Labelled as an example on screen, not only to assistive
            // technology, so its names are never read as a visitor's own
            // speakers (#301).
            <section className={styles.example} aria-labelledby="example-title">
              <h2 id="example-title">Example conversation</h2>
              <p>A recorded example with synthetic voices.</p>
              <RecordedTranscriptReplay
                variant="playground"
                className={styles.replay}
              />
            </section>
          }
          help={
            <>
              <HowItWorks />
              <SpeakerLimitNotice />
            </>
          }
        />
      </section>
    </div>
  );
}
