import ClassicPool from './ClassicPool';
import { release } from './classic-release';

export function PoolEntry() {
  return <ClassicPool pin={release} />;
}
