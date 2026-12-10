import { createOffice } from './office.js';
import { createBridge } from './bridge.js';
import { createUI, loadingText } from './ui.js';

const params = new URLSearchParams(location.search);
const status = document.getElementById('status');
const text = loadingText(params);
status.textContent = text.loading;

try {
  const office = await createOffice({
    canvas: document.getElementById('scene'),
    stage: document.getElementById('stage'),
    quality: params.get('q') === 'high' ? 'high' : 'light',
  });
  const bridge = createBridge({ params });
  createUI({ office, bridge, params });
  bridge.start();
  window.office = { office, bridge }; // for the console and for tests
} catch (err) {
  console.error(err);
  status.hidden = false;
  status.textContent = text.loadFailed;
}
