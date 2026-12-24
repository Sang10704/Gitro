import assert from 'node:assert/strict';
import { inventory, permanent, encodeReward, grantItems } from '../server/rewards.mjs';

const rewardItems = ['cue:dongson', 'champion:banhkha', 'cloth:emerald'];
const start = 100000000,
  day = 86400000;
for (const rewardDays of [1, 3, 7]) {
  const { rewardType, rewardItemId } = encodeReward({
    rewardDays,
    rewardItems: [...rewardItems, ...rewardItems],
  });
  const { patch, granted } = grantItems({}, rewardType, rewardItemId, start);
  assert.deepEqual(granted, rewardItems);
  const until = start + day * rewardDays;
  for (const key of rewardItems) assert.equal(patch.itemExpiries[key], until);
  const users = [
    { ...patch, selectedCue: 'dongson', selectedChampion: 'banhkha', selectedCloth: 'emerald' },
    {
      item_expiries: JSON.stringify(patch.itemExpiries),
      selected_cue: 'dongson',
      selected_champion: 'banhkha',
      selected_cloth: 'emerald',
      unlocked_cues: JSON.stringify(patch.unlockedCues),
      unlocked_champions: JSON.stringify(patch.unlockedChampions),
      unlocked_cloths: JSON.stringify(patch.unlockedCloths),
    },
  ];
  for (const user of users) {
    assert.equal(inventory(user, until - 1).selectedCue, 'dongson');
    assert.ok(!permanent(user, 'cue', 900).includes('dongson'));
    const expired = inventory(user, until);
    assert.equal(expired.selectedCue, 'classic');
    assert.equal(expired.selectedChampion, 'male');
    assert.equal(expired.selectedCloth, 'navy');
    assert.deepEqual(expired.itemExpiries, {});
    const extended = grantItems(user, rewardType, rewardItemId, start + 1).patch;
    assert.equal(extended.itemExpiries['cue:dongson'], until + day * rewardDays);
    const upgraded = grantItems(user, 'cue', 'dongson', start + 1).patch;
    assert.ok(upgraded.unlockedCues.includes('dongson'));
    assert.ok(!grantItems(upgraded, rewardType, rewardItemId, start + 2).patch.itemExpiries['cue:dongson']);
  }
}
assert.equal(encodeReward({ rewardItems, rewardDays: 2 }), null);
assert.equal(encodeReward({ rewardItems: ['cue:nope'] }), null);
console.log('Timed rewards passed');
