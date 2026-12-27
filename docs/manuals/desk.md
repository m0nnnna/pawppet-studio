# At a desk: typing hands, a mouse, resting arms

For a character that sits at a computer. These are settings in `model.json`, with drawings of your own or from [redraw.ts](../../tools/redraw.ts), about $0.07 to $0.09 each. There is no ready tool for the cutting:
every picture is different. All positions are pixels of the canvas. `src/model/format.ts` has every field.

## A larger picture

1. **Sketch the new size, free:** today's picture in its place, and rough shapes around it. Leave room beside the tail, or its tip leaves the picture when it wags.
2. **Have the larger picture drawn.** Then put today's pixels back over it and look at the seams.
3. **Then the layers,** one drawing each: the tail alone, the body without desk and arms, and the desk with nobody there. Hands and arms are cut from the larger picture.
4. Move everything the character had by the new left and top margin: boxes, meshes, locks, charms and pivots.

- `rig.tail`: points along the middle of the tail, root to tip. It bends along its length. It has to be drawn whole, also where it is hidden, and must not cross itself.
- `rig.scene`: the size of the part the character moves in. Everything below `rig.bodyPivot` stays put.
- `typing` on each hand, a part with the role `prop` and a `side`: `wrist`, up to four `fingers`, and `width`, half a fingertip. Cut only skin and its outline, or keys go up along with a finger.
- `rig.alive.typing: false` keeps the hands still until you really type (Linux only, see Typing along in [studio.md](../studio.md)).

## A hand that moves a mouse

One drawing of the same arm with its hand on a mouse. Make three parts with the role `prop`: the mouse alone, the arm on the keys, and the arm on the mouse **without** the mouse in it. Fill in what the old arm was hiding.

`rig.mouse`:

- `alone`: the part that is only the mouse. `covered`: true if the sleeve hides it while typing.
- `typing` and `holding`: for each drawing of the arm its `part`, where the `hand` is, and `still`, two distances. Up to the first one everything goes along with the hand, and from the second on nothing does.
- `buttons`: the two fingertips on the left and right button. `width`: half a fingertip. `room`: how many pixels the mouse may go each way.

If it moves too much or too little, change `TRAVEL` in `src/model/mousing.ts`.

## An arm that rests in a pose

The elbow stays on the desk, the forearm swings up, and the hand rests at the head. One drawing for each pose: the forearm with its hand, on green, with the body left out. Add it as the last part, with the role `prop`, and this to `rig`:

```json
"holds": [{
  "id": "head", "label": "Thinking", "key": "h", "when": "head",
  "arm": "arm_head", "shows": [], "hides": ["arm_right"],
  "elbow": [1495, 1180], "wrist": [1345, 690], "from": [1215, 1185],
  "pose": { "ParamAngleZ": 6, "ParamAngleY": -3 }
}]
```

- `elbow` and `wrist` are measured in the drawing, and `from` is the wrist while the hand is on the keys. The elbow never moves. Keep it down: an arm with its elbow in the air looks wrong.
- `pose` leans the head into the hand.
- `when: "head"` lets the webcam bring it up. Leave it out for a pose with only a button.
- `key` is a small letter other than W and V.

**Both arms,** such as crossed arms, add `second` (the other arm), `away` (the hand on the keys goes out of sight first, or it would have three hands) and `back` (leaning back around a point at the hips).
`second` has to begin completely behind something, with its elbow close to where it ends up.

**Judge it:** draw it at 0, 5, 20, 35, 50, 65, 80 and 100% of the way up, then resting with the head turned each way and with every hat.
