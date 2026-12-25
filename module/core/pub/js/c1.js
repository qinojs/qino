const w = globalThis;
const d = w.document;

/* Waits for the execution of the function (min) and then executes the last call, but waits maximal (max) milliseconds.
*  If the function-scope changes, the function executes immediately (good for event-delegation)
*/
export function debounce(fn, options) {
  if (typeof options === 'number') options = {min:options, max:options*2};
  let inst,
    args,
    timerMin = 0,
    timerMax = 0,
    triggered = true;
  const trigger = () => {
    triggered = true;
    clearTimeout(timerMax);
    clearTimeout(timerMin);
    timerMax = 0;
    fn.apply(inst, args);
  };
  const wrapped = function() {
    inst !== this && !triggered && trigger();
    triggered = false;
    inst = this;
    args = arguments;
    clearTimeout(timerMin);
    timerMin = setTimeout(trigger, options.min);
    !timerMax && options.max && (timerMax = setTimeout(trigger, options.max));
  };
  wrapped.trigger = function(){
    args = arguments;
    trigger();
  };
  return wrapped;
}

/* eventer */
export const Eventer = {
  _getEvents : function(n) {
    this._Es ||= {};
    this._Es[n] ||= [];
    return this._Es[n];
  },
  on: function(ns, fn) {
    for (const n of ns.split(' ')) this._getEvents(n).push(fn);
  },
  off: function(ns, fn) {
    for (const n of ns.split(' ')) {
      const events = this._getEvents(n);
      const i = events.indexOf(fn);
      if (i !== -1) this._Es[n] = events.filter((_, j) => j !== i); // a copy: trigger() may be walking the list
    }
  },
  trigger: function(ns, e) {
    for (const n of ns.split(' ')) {
      this._getEvents(n).forEach(fn => fn.call(this, e));
    }
  }
};


/* dom: single element from html; skips leading whitespace text nodes */
export const dom = {
  el: html => {
    const tmpl = d.createElement('template');
    tmpl.innerHTML = html;
    return tmpl.content.firstElementChild;
  }
};

const dataEl = d.querySelector('#qino-data');
if (dataEl) {
  const data = JSON.parse(dataEl.textContent);
  for (const k in data) {
    if (w[k] === undefined || w[k] instanceof Element) w[k] = data[k]; // an element's id is a global too
  }
}
//document.cookie = "q1_dpr=" + devicePixelRatio + "; path=/; SameSite=Strict" + (location.protocol === "https:" ? "; Secure" : "") + ";";
