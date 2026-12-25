import { api } from '@qino/pub/api.js';

const btn = document.getElementById('saveButton');
const editorEl = document.getElementById('editor');
const mime   = editorEl.getAttribute('mime');
const query  = new URLSearchParams(location.search);
const file   = query.get('file');
// the capability that opened this page also authorises the save
const exp    = query.get('exp') ?? undefined;
const sig    = query.get('sig') ?? undefined;
const cmLine = parseInt(editorEl.getAttribute('line'), 10) - 1;
const cmCol  = editorEl.getAttribute('col')-1;

function saveFile(content){
  btn.style.backgroundColor = '#fea';
  btn.title = '';
  api.fileEditor.save.put({ file, content, exp, sig }).then(asw => {
    if (!asw) throw new Error('Not saved: no access');
    btn.style.backgroundColor = '';
    btn.style.display = 'none';
  }).catch(err => {
    btn.style.backgroundColor = '#faa';
    btn.title = err.message;
  });
}

btn.addEventListener('click', () => saveFile(editor.getValue()));


function saveEvent(e){
  if (e.key === 's' && (e.ctrlKey || e.metaKey)) {
    btn.dispatchEvent(new Event('click'));
    e.preventDefault();
  }
}
const editor = CodeMirror.fromTextArea(editorEl, {
  lineNumbers: true,
  theme:       'eclipse',
  mode:        {name:mime, globalVars:true},
  keyMap:      'sublime',
  extraKeys:   {"Ctrl-Space": "autocomplete"},
  lineWrapping:true,
  matchTags:   {bothTags: true},
  showTrailingSpace: true,
  indentWithTabs: true,
  smartIndent: true,
  indentUnit: 4,
  tabSize: 4,
  highlightSelectionMatches: {showToken: /\w/, annotateScrollbar: true},
});
editor.focus();
editor.getWrapperElement().ownerDocument.addEventListener('keydown', saveEvent);

editor.on('change', ()=>{
  btn.style.display = 'block';
  btn.style.backgroundColor = '#faa';
});

if (cmLine >= 0) {
  setTimeout(()=>{
    editor.setCursor(cmLine, cmCol);
    editor.addLineClass(cmLine, null, 'markLine');
    const line = document.querySelector('.CodeMirror-lines .markLine');
    line?.scrollIntoView({ behavior: 'auto', block:'center'});
  }, 200);
}
