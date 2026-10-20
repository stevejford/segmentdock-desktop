import type { CSSProperties } from "react";
import mascotSprites from "../../../../../assets/mascot-sprites.png";
import "./invite-friends-art.css";

export function InviteFriendsArt() {
  return (
    <div className="invite-friends-art" aria-hidden="true" style={{ "--invite-sprite": `url(${mascotSprites})` } as CSSProperties}>
      <span className="invite-art-face invite-art-host" />
      <svg className="invite-art-handoff" viewBox="0 0 64 24" fill="none">
        <path d="M2 12h55m-7-7 7 7-7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <circle className="invite-art-spark" cx="5" cy="12" r="3" fill="currentColor" />
      </svg>
      <div className="invite-art-friends">
        <span className="invite-art-face invite-art-coral" />
        <span className="invite-art-face invite-art-orange" />
        <span className="invite-art-face invite-art-violet" />
      </div>
    </div>
  );
}
