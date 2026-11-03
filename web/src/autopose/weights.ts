import { loadModel, type Manifest } from './mlp.ts';

// Trained locally from the game's own clips (tools/autopose/train.py) and never committed, so they may be absent.
const manifests = import.meta.glob<Manifest>('./weights/autopose.json', { import: 'default', eager: true });
const bins = import.meta.glob<string>('./weights/*.bin', { query: '?url', import: 'default', eager: true });

export const autoPoseAvailable = () => Object.keys(manifests).length > 0;

export async function loadAutoPose() {
  const manifest = Object.values(manifests)[0];
  if (!manifest) throw new Error('no AutoPose weights on this machine');
  return loadModel(manifest, async (file) => {
    const url = bins[`./weights/${file}`];
    if (!url) throw new Error(`missing ${file}`);
    return (await fetch(url)).arrayBuffer();
  });
}
