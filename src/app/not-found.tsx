import Link from "next/link";
import chrome from "@/design/site-chrome.module.css";
import { AccountCheck } from "./header-account";

// A branded 404 in the playground's chrome replaces Next's stock body (#167).
export default function NotFound() {
  return (
    <section aria-labelledby="not-found-heading">
      <AccountCheck />
      <h1 id="not-found-heading">That page does not exist</h1>
      <p>
        The address you followed is not one of this site&apos;s pages. The
        playground is on the home page.
      </p>
      <p className={chrome.actions}>
        <Link className={chrome.button} href="/">
          Back to the playground
        </Link>
      </p>
    </section>
  );
}
