import ceramicVaseUrl from '../assets/images/sample_ceramic_vase_1797682520803.jpg';
import vintageCameraUrl from '../assets/images/sample_vintage_camera_1797682521175.jpg';
import deskLampUrl from '../assets/images/sample_desk_lamp_1797682521840.jpg';

export interface SampleAsset {
  id: string;
  label: string;
  fileName: string;
  url: string;
  description: string;
}

export const SAMPLE_ASSETS: SampleAsset[] = [
  {
    id: 'ceramic-vase',
    label: 'Fluted Vase',
    fileName: 'fluted-ceramic-vase.jpg',
    url: ceramicVaseUrl,
    description: 'Matte ceramic amphora on studio sweep',
  },
  {
    id: 'vintage-camera',
    label: 'Rangefinder',
    fileName: 'rangefinder-camera.jpg',
    url: vintageCameraUrl,
    description: 'Brushed silver 35mm camera body',
  },
  {
    id: 'desk-lamp',
    label: 'Dome Lamp',
    fileName: 'brass-desk-lamp.jpg',
    url: deskLampUrl,
    description: 'Charcoal and brushed brass lamp',
  },
];

export async function loadSampleAsFile(sample: SampleAsset): Promise<File> {
  const res = await fetch(sample.url);
  if (!res.ok) {
    throw new Error(`Could not load sample image "${sample.label}".`);
  }
  const blob = await res.blob();
  return new File([blob], sample.fileName, { type: blob.type || 'image/jpeg' });
}
