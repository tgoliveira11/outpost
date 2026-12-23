// Enpass may fill the DOM before hydration without dispatching change events.
// A human interaction owns the form from then on. Never retry a rejected POST.
export function observeFill(form: HTMLFormElement, name: "email"|"password") {
  if (new URL(form.action).origin!==location.origin) return;
  const controller=new AbortController();
  const check=()=>{
    const field=form.elements.namedItem(name);
    if (document.hidden || !form.isConnected || !(field instanceof HTMLInputElement) ||
        !field.value || !form.checkValidity()) return;
    stop();
    form.requestSubmit();
  };
  const interval=setInterval(check,name==="password"?450:6000);
  const timeout=setTimeout(()=>{check();stop()},9000);
  function stop(event?:Event){
    if(event?.type==="keydown" && !event.isTrusted) return;
    clearInterval(interval);
    clearTimeout(timeout);
    controller.abort();
  }
  for (const event of ["pointerdown","keydown","paste","submit","pagehide"]) {
    window.addEventListener(event,stop,{capture:true,signal:controller.signal});
  }
  return stop;
}

export function observeCode(form: HTMLFormElement, backup: HTMLDetailsElement) {
  const field=form.elements.namedItem("code");
  if (!(field instanceof HTMLInputElement) || !backup || backup.open ||
      new URL(form.action).origin!==location.origin) return;
  const controller=new AbortController();
  const options={signal:controller.signal};
  let timer:ReturnType<typeof setTimeout>|undefined;
  const complete=()=>/^[0-9]{6}$/.test(field.value);
  let previous=field.value;
  const poll=setInterval(()=>{
    if (field.value!==previous) changed();
  },150);
  const deadline=setTimeout(()=>clearInterval(poll),9000);
  function stop(){
    clearInterval(poll);
    clearTimeout(deadline);
    clearTimeout(timer);
    controller.abort();
  }
  const changed=()=>{
    previous=field.value;
    clearTimeout(timer);
    if (!complete()) return;
    timer=setTimeout(()=>{
      if (field.value!==previous || !form.isConnected || backup.open || !complete() || document.hidden) return;
      stop();
      form.requestSubmit();
    },200);
  }
  field.addEventListener("input",changed,options);
  field.addEventListener("change",changed,options);
  form.addEventListener("submit",stop,options);
  backup.addEventListener("toggle",stop,options);
  window.addEventListener("pagehide",stop,options);
  changed();
  return stop;
}
