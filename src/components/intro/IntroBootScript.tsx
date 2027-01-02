import { INTRO_SEEN_KEY, INTRO_SKIP_ATTR } from './introConfig';

// Fail closed: no animation on ordinary browsers, deep links, reduced motion or storage failure.
// The app is already rendering under the decorative layer; no auth or network awaits the intro.
const BOOT = `(function(){try{var d=document.documentElement;
var standalone=matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
var path=location.pathname.replace(/\\/$/,'')||'/';
if(!standalone||navigator.onLine===false||!['/','/dashboard'].includes(path)||document.visibilityState==='hidden'||matchMedia('(prefers-reduced-motion: reduce)').matches||sessionStorage.getItem('${INTRO_SEEN_KEY}')==='1')return;
// Do not add a brand animation after a slow initial document response.
if(performance.now()>1200){sessionStorage.setItem('${INTRO_SEEN_KEY}','1');return;}
var timer=0;function stop(){clearTimeout(timer);d.removeAttribute('${INTRO_SKIP_ATTR}');document.removeEventListener('click',click,true);document.removeEventListener('keydown',keys,true);window.removeEventListener('pagehide',stop);}
function click(e){if(e.target instanceof Element&&e.target.closest('[data-ca-intro-overlay]')){e.preventDefault();stop();}}
function keys(e){if(e.key==='Escape'||e.key==='Tab'){stop();}}
sessionStorage.setItem('${INTRO_SEEN_KEY}','1');document.addEventListener('click',click,true);document.addEventListener('keydown',keys,true);window.addEventListener('pagehide',stop,{once:true});d.setAttribute('${INTRO_SKIP_ATTR}','play');timer=setTimeout(stop,3650);
}catch(e){document.documentElement.removeAttribute('${INTRO_SKIP_ATTR}');}})();`;

export default function IntroBootScript() {
  return <script dangerouslySetInnerHTML={{ __html: BOOT }} />;
}
