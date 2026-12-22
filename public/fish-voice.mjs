const openings = [
  '咕噜，', '唔，', '嘿嘿，', '嗯哼，', '哦鲸鲸，', '好啦，'
]

export const EXPRESSIONS = ['calm', 'thinking', 'proud', 'upset']
export const EXPRESSION_NAMES = ['平静', '思考', '得意', '不服']

export function moveLine(player, selected, focus) {
  const size = selected.cells.length
  const variant = (selected.move.x * 7 + selected.move.y * 3 + selected.move.orientation + player) % openings.length
  const intro = openings[variant]
  const lines = focus === 'block' ? [
    `这 ${selected.block} 个斜角入口，本鱼先收下啦。`,
    `本鱼堵了 ${selected.block} 个口子。尾巴才没有翘呢。`,
    `这 ${selected.block} 个入口归本鱼啦，慢慢绕吧！`
  ] : focus === 'expand' ? [
    `本鱼多留了 ${selected.spread} 个斜角，下回合接着游！`,
    `多了 ${selected.spread} 个斜角呀。本鱼还有地方伸尾巴。`,
    `这一手给本鱼留出 ${selected.spread} 个新入口，够用啦！`
  ] : [
    `本鱼先铺 ${size} 格。大块还有地儿，就先吃掉这片！`,
    `这 ${size} 格本鱼拿走啦。小块留着钻缝。`,
    `一口铺下 ${size} 格，尾巴都轻快啦。`
  ]
  return intro + lines[variant % lines.length]
}

export function blockedLine(count, actor, index) {
  const reactions = [
    `哼，${actor}堵了本鱼 ${count} 个斜角。尾巴一甩，换条路！`,
    `唔，${count} 个口子就这么没了。本鱼记小本本啦。`,
    `哦鲸鲸，${actor}拿走本鱼 ${count} 个入口！本鱼还有别处可看。`
  ]
  return reactions[index % reactions.length]
}

export const PASS_LINE = '呜，本鱼没地方下啦。这局先把尾巴收起来。'
