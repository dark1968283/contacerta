import { INTRO_SEEN_KEY, INTRO_SKIP_ATTR } from './introConfig';

// Runs before the splash is painted; once per tab, even without hydration.
const BOOT = `try{var d=document.documentElement;if(sessionStorage.getItem('${INTRO_SEEN_KEY}')==='1'){d.setAttribute('${INTRO_SKIP_ATTR}','skip')}else{sessionStorage.setItem('${INTRO_SEEN_KEY}','1')}}catch(e){}`;

export default function IntroBootScript() {
  return <script dangerouslySetInnerHTML={{ __html: BOOT }} />;
}
