import { INTRO_SKIP_ATTR } from './introConfig';

// Once per full document load, including reloads, on both site and installed app.
// Do not restart on client navigation, restored history, deep links or slow/offline starts.
const BOOT = `(function(){try{var d=document.documentElement;
if(window.__caIntroBooted)return;window.__caIntroBooted=true;
var path=location.pathname.replace(/\\/$/,'')||'/';
var nav=performance.getEntriesByType('navigation')[0];
if(navigator.onLine===false||!['/','/dashboard'].includes(path)||document.visibilityState==='hidden'||matchMedia('(prefers-reduced-motion: reduce)').matches||(nav&&nav.type==='back_forward')||performance.now()>1200)return;
var timer=0;function stop(){clearTimeout(timer);d.removeAttribute('${INTRO_SKIP_ATTR}');document.removeEventListener('click',click,true);document.removeEventListener('keydown',keys,true);window.removeEventListener('pagehide',stop);}
function click(e){if(e.target instanceof Element&&e.target.closest('[data-ca-intro-overlay]')){e.preventDefault();stop();}}
function keys(e){if(e.key==='Escape'||e.key==='Tab'){stop();}}
document.addEventListener('click',click,true);document.addEventListener('keydown',keys,true);window.addEventListener('pagehide',stop,{once:true});d.setAttribute('${INTRO_SKIP_ATTR}','play');timer=setTimeout(stop,3650);
}catch(e){document.documentElement.removeAttribute('${INTRO_SKIP_ATTR}');}})();`;

export default function IntroBootScript() {
  return <script dangerouslySetInnerHTML={{ __html: BOOT }} />;
}
