// The pictures that Slack writes as names, ":warning:". Those that people and apps use most; any other name stays as typed, and so do
// the pictures that a workspace has made for itself.
const NAMES: Record<string, string> = {
  '+1': '👍', thumbsup: '👍', '-1': '👎', thumbsdown: '👎', ok_hand: '👌', wave: '👋', pray: '🙏', clap: '👏', raised_hands: '🙌', muscle: '💪', handshake: '🤝',
  point_up: '☝️', point_down: '👇', point_left: '👈', point_right: '👉', point_up_2: '👆', raised_hand: '✋', hand: '✋', v: '✌️', crossed_fingers: '🤞', writing_hand: '✍️',
  smile: '😄', smiley: '😃', grinning: '😀', grin: '😁', laughing: '😆', satisfied: '😆', joy: '😂', rolling_on_the_floor_laughing: '🤣', rofl: '🤣', sweat_smile: '😅',
  slightly_smiling_face: '🙂', simple_smile: '🙂', upside_down_face: '🙃', blush: '😊', innocent: '😇', wink: '😉', relaxed: '☺️', relieved: '😌', heart_eyes: '😍',
  yum: '😋', stuck_out_tongue: '😛', stuck_out_tongue_winking_eye: '😜', sunglasses: '😎', star_struck: '🤩', partying_face: '🥳', smirk: '😏', neutral_face: '😐',
  expressionless: '😑', no_mouth: '😶', face_with_rolling_eyes: '🙄', thinking_face: '🤔', thinking: '🤔', hugging_face: '🤗', shushing_face: '🤫', zipper_mouth_face: '🤐',
  grimacing: '😬', sleeping: '😴', confused: '😕', slightly_frowning_face: '🙁', worried: '😟', disappointed: '😞', pensive: '😔', cry: '😢', sob: '😭', weary: '😩',
  tired_face: '😫', scream: '😱', fearful: '😨', cold_sweat: '😰', flushed: '😳', exploding_head: '🤯', angry: '😠', rage: '😡', triumph: '😤', facepalm: '🤦', face_palm: '🤦',
  shrug: '🤷', man_shrugging: '🤷‍♂️', woman_shrugging: '🤷‍♀️', saluting_face: '🫡', melting_face: '🫠', smiling_face_with_tear: '🥲', pleading_face: '🥺', skull: '💀', ghost: '👻',
  robot_face: '🤖', clown_face: '🤡', see_no_evil: '🙈', eyes: '👀', brain: '🧠', bow: '🙇', runner: '🏃', heart: '❤️', broken_heart: '💔', blue_heart: '💙', green_heart: '💚',
  yellow_heart: '💛', purple_heart: '💜', orange_heart: '🧡', black_heart: '🖤', white_heart: '🤍', fire: '🔥', sparkles: '✨', star: '⭐', star2: '🌟', boom: '💥', collision: '💥',
  zap: '⚡', tada: '🎉', confetti_ball: '🎊', trophy: '🏆', medal: '🏅', gift: '🎁', birthday: '🎂', beers: '🍻', coffee: '☕', pizza: '🍕', rocket: '🚀', ship: '🚢', '100': '💯',
  white_check_mark: '✅', heavy_check_mark: '✔️', ballot_box_with_check: '☑️', x: '❌', negative_squared_cross_mark: '❎', heavy_plus_sign: '➕', heavy_minus_sign: '➖',
  warning: '⚠️', rotating_light: '🚨', no_entry: '⛔', no_entry_sign: '🚫', octagonal_sign: '🛑', construction: '🚧', exclamation: '❗', heavy_exclamation_mark: '❗',
  bangbang: '‼️', question: '❓', grey_question: '❔', information_source: 'ℹ️', bulb: '💡', bell: '🔔', no_bell: '🔕', loudspeaker: '📢', mega: '📣', speech_balloon: '💬',
  red_circle: '🔴', large_orange_circle: '🟠', large_yellow_circle: '🟡', large_green_circle: '🟢', large_blue_circle: '🔵', white_circle: '⚪', black_circle: '⚫',
  large_green_square: '🟩', large_red_square: '🟥', large_yellow_square: '🟨', small_red_triangle: '🔺', small_red_triangle_down: '🔻', arrow_right: '➡️', arrow_left: '⬅️',
  arrow_up: '⬆️', arrow_down: '⬇️', arrow_upper_right: '↗️', arrow_lower_right: '↘️', arrows_counterclockwise: '🔄', repeat: '🔁', hourglass: '⌛', hourglass_flowing_sand: '⏳',
  stopwatch: '⏱️', alarm_clock: '⏰', clock1: '🕐', calendar: '📅', date: '📅', spiral_calendar_pad: '🗓️', memo: '📝', pencil: '📝', pencil2: '✏️', clipboard: '📋', pushpin: '📌',
  round_pushpin: '📍', paperclip: '📎', link: '🔗', lock: '🔒', unlock: '🔓', key: '🔑', mag: '🔍', mag_right: '🔎', bug: '🐛', beetle: '🐞', wrench: '🔧', hammer: '🔨',
  hammer_and_wrench: '🛠️', gear: '⚙️', package: '📦', computer: '💻', desktop_computer: '🖥️', iphone: '📱', email: '📧', envelope: '✉️', inbox_tray: '📥', outbox_tray: '📤',
  file_folder: '📁', open_file_folder: '📂', page_facing_up: '📄', bookmark: '🔖', books: '📚', book: '📖', bar_chart: '📊', chart_with_upwards_trend: '📈',
  chart_with_downwards_trend: '📉', moneybag: '💰', dollar: '💵', shield: '🛡️', test_tube: '🧪', microscope: '🔬', globe_with_meridians: '🌐', earth_asia: '🌏', cloud: '☁️',
  sunny: '☀️', rainbow: '🌈', snowflake: '❄️', palm_tree: '🌴', house: '🏠', airplane: '✈️', car: '🚗', checkered_flag: '🏁', triangular_flag_on_post: '🚩', dart: '🎯', new: '🆕',
  sos: '🆘', soon: '🔜', thread: '🧵', zzz: '💤'
}

/** Not in "10:30:45" or in a path: nothing that belongs to a word stands right beside it. A colour of skin goes with its hand. */
const NAME = /(?<![\p{L}\p{N}:/])((?::[a-z0-9_+'-]+:(?::skin-tone-[2-6]:)?)+)(?![\p{L}\p{N}:/])/gu

/** A text of Slack with its pictures. */
export const withEmoji = (text: string): string =>
  text.replace(NAME, (run) => run.replace(/:([a-z0-9_+'-]+):(?::skin-tone-[2-6]:)?/g, (typed, name: string) => (Object.hasOwn(NAMES, name) ? NAMES[name]! : typed)))
