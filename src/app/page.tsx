import Playground from "./playground";
import { HowItWorks, SpeakerLimitNotice } from "./static-sections";
import { HOW_IT_WORKS_AUDIO } from "@/lib/messages";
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
          behind the speaker while the session separates voices.
        </p>
        <p className={styles.preflight}>
          Sign in with Google or GitHub to start. {PLAYGROUND_CAPACITY_SENTENCE}{" "}
          {HOW_IT_WORKS_AUDIO}
        </p>
        <Playground
          staticSections={
            <>
              <RecordedTranscriptReplay
                variant="playground"
                className={styles.replay}
              />
              <HowItWorks />
              <SpeakerLimitNotice />
            </>
          }
        />
      </section>
    </div>
  );
}
