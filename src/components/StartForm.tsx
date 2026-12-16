import { ActionForm } from "./ActionForm";
import { SpeakBox } from "./SpeakBox";
import { createTrack } from "@/app/actions";

/** Build a profile from your own words (typed or spoken), with or without a resume. */
export function StartForm({ first }: { first: boolean }) {
  return (
    <div className="mx-auto max-w-2xl">
      <p className="eyebrow">{first ? "Let's get started" : "New career track"}</p>
      <h1 className="mt-2 text-4xl leading-tight font-semibold">
        {first ? "Tell me what you're looking for." : "What else do you want to go after?"}
      </h1>
      <p className="mt-3 text-ink-2">
        Talk or type like you would to a friend. I&apos;ll build your profile, find jobs that fit, and keep looking every day.
      </p>

      <ActionForm action={createTrack} submitLabel="Build my profile and find jobs" pendingLabel="Building your profile…" submitClassName="btn-accent" className="mt-8">
        <SpeakBox
          name="about"
          rows={7}
          placeholder={
            first
              ? "e.g. I'm a Python developer with 4 years in fintech. I want to move into music or audio tech, or entertainment. $120K or more, remote or hybrid in Tampa, Miami, New York or San Diego. Not Orlando."
              : "e.g. I'm also a photographer. I shoot portraits and events and want paid shoots or a studio job in Tampa."
          }
        />
        <label className="mt-6 block rounded-2xl border border-dashed border-line bg-card/60 p-5">
          <span className="block text-sm font-medium">Add a resume (optional)</span>
          <span className="block text-xs text-muted">
            PDF or Word. No resume? I&apos;ll write one from what you tell me, and you can check it before anything is sent.
          </span>
          <input type="file" name="resume" accept=".pdf,.docx,.txt" className="mt-3 block text-sm file:mr-3 file:rounded-full file:border-0 file:bg-paper-2 file:px-4 file:py-2 file:text-sm file:font-medium" />
        </label>
      </ActionForm>
    </div>
  );
}
