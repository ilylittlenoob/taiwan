/** 招牌：全部是虛構的店名。圖集上半是橫招（4 欄 16 列，4:1），下半是直招（16 欄 4 列，1:4） */
export type Trade = 'food' | 'drink' | 'store' | 'med' | 'tech' | 'moto' | 'game' | 'betel' | 'temple' | 'life' | 'stay' | 'drone' | 'vr' | 'mind' | 'wear' | 'corp';
/** box 燈箱（亮底）、tube 霓虹燈管（暗底）、led 點陣、holo 切角的全息面板（暗底、掃描線、圖紋） */
export type Look = 'box' | 'tube' | 'led' | 'holo';
export interface Sign {
  id: number;
  name: string;
  /** 直招的短名 */
  short: string;
  small: string;
  trade: Trade;
  look: Look;
  bg: string;
  ink: string;
  glow: number;
}
export const SIGNS = { h: { cols: 4, rows: 16 }, v: { cols: 16, rows: 4 } } as const;

const LIST: [string, string, string, Trade, Look, string, string, number][] = [
  ['風城米粉湯', '米粉湯', '一九八七老灶', 'food', 'tube', '#120608', '#ff6a3c', 0xff5a30],
  ['零重力貢丸', '貢丸', '懸浮慢煮', 'food', 'holo', '#1a0604', '#ff7a48', 0xff4a28],
  ['炊煙牛肉麵', '牛肉麵', '分子紅燒', 'food', 'holo', '#1c0e02', '#ffb040', 0xffa030],
  ['電漿鹽酥雞', '鹽酥雞', '三秒酥炸', 'food', 'led', '#0a0502', '#ffb02e', 0xffa030],
  ['夜半滷味', '滷味', '凌晨四點收', 'food', 'tube', '#0c0a04', '#ffc23c', 0xffb040],
  ['合成鰻魚飯', '鰻魚飯', '培養槽直送', 'food', 'tube', '#0a0410', '#ff4fb0', 0xff2a9d],
  ['九降風食堂', '食堂', '定食 晚酌', 'food', 'holo', '#041026', '#6ab0ff', 0x5a9cff],
  ['細胞燒肉', '燒肉', '無煙 無牛', 'food', 'holo', '#1c0406', '#ff5a4a', 0xff4430],
  ['霧裡茶行', '茶行', '東方美人', 'drink', 'holo', '#02160e', '#48ffb0', 0x35ffb0],
  ['量子手搖', '手搖茶', '半糖 零重力', 'drink', 'tube', '#02101a', '#2fe4ff', 0x18e0ff],
  ['深夜咖啡因', '咖啡', '直接注入', 'drink', 'tube', '#0d0806', '#ffb878', 0xffa860],
  ['酒場 迎曦', '酒場', '地下一階', 'drink', 'holo', '#18020e', '#ff4aa8', 0xff2a9d],
  ['液態氮冰室', '冰室', '攝氏負一九六', 'drink', 'led', '#020a10', '#7ae8ff', 0x60d8ff],
  ['無人便利 零', '零', '24H 無感結帳', 'store', 'holo', '#02161a', '#40fff0', 0x40ffe0],
  ['全天候補給', '補給站', '自動出貨', 'store', 'holo', '#081020', '#a8d0ff', 0x9ac4ff],
  ['奈米五金', '五金', '什麼都印得出來', 'store', 'led', '#0c0a02', '#ffd84a', 0xffd84a],
  ['軌道雜貨', '雜貨', '月面直送', 'store', 'tube', '#080414', '#a08cff', 0x8a70ff],
  ['義體診所', '義體', '關節 神經 眼球', 'med', 'tube', '#021210', '#38ffcf', 0x35ffc8],
  ['基因藥局', '藥局', '依你的序列調劑', 'med', 'holo', '#02160c', '#58ffa0', 0x50ffa0],
  ['明眸光學', '眼球', '視網膜升級', 'med', 'holo', '#040c26', '#6ab4ff', 0x6aa4ff],
  ['脊椎工坊', '脊椎', '當日安裝', 'med', 'led', '#02100e', '#48ffd8', 0x40ffd0],
  ['記憶當舖', '當舖', '買賣 抵押', 'mind', 'tube', '#120210', '#ff48c8', 0xff30b8],
  ['夢境沖洗', '夢境', '一夜 三十格', 'mind', 'holo', '#0e0420', '#b880ff', 0xa060ff],
  ['遺忘事務所', '遺忘', '保證乾淨', 'mind', 'led', '#0a0414', '#d890ff', 0xc070ff],
  ['人格備份', '備份', '每日 異地', 'mind', 'holo', '#040c1e', '#58c0ff', 0x48a8ff],
  ['二手晶片行', '晶片', '收購 維修', 'tech', 'led', '#010a08', '#38ff9a', 0x35ff9a],
  ['竹風電子', '電子', '更小 更冷 更快', 'tech', 'holo', '#021224', '#4fd8ff', 0x30b8ff],
  ['資料救援', '救援', '硬碟 腦波', 'tech', 'tube', '#02060f', '#5c9cff', 0x4a88ff],
  ['超頻實驗室', '超頻', '液冷 改壓', 'tech', 'holo', '#160604', '#ff8a48', 0xff7030],
  ['光纖接骨', '接骨', '斷線重生', 'tech', 'tube', '#040e10', '#40f0e0', 0x30e8d8],
  ['蜂群無人機', '蜂群', '出租 編隊', 'drone', 'holo', '#0c0620', '#a878ff', 0x9a50ff],
  ['低空快遞', '快遞', '十分鐘到窗口', 'drone', 'led', '#0c0802', '#ffb848', 0xffa830],
  ['旋翼醫院', '旋翼', '當日取件', 'drone', 'tube', '#0a0410', '#c06aff', 0xb058ff],
  ['阿榮磁浮', '磁浮', '懸吊 線圈', 'moto', 'holo', '#1a0604', '#ff6a40', 0xff5038],
  ['反重力改裝', '改裝', '底盤 浮力環', 'moto', 'tube', '#100604', '#ff8a2a', 0xff8a28],
  ['極速電池', '電池', '三十秒換裝', 'moto', 'led', '#0c0a02', '#ffe048', 0xffd040],
  ['機甲夾娃娃', '夾娃娃', '保證取物', 'game', 'tube', '#14030f', '#ff6ad0', 0xff50c0],
  ['電子遊藝場', '遊藝場', '未滿十八禁止', 'game', 'led', '#08020f', '#ff4adf', 0xe040ff],
  ['沉浸艙 一號', '沉浸艙', '包廂 過夜', 'vr', 'holo', '#021020', '#48b8ff', 0x20a8ff],
  ['第二人生', '人生', '重新開始', 'vr', 'tube', '#02081a', '#6a8cff', 0x5a7cff],
  ['神經網咖', '網咖', '直連 免鍵盤', 'vr', 'led', '#020a12', '#30d0ff', 0x20c8ff],
  ['雙子星檳榔', '檳榔', '提神', 'betel', 'led', '#0c020a', '#ff5ac8', 0xff40b0],
  ['翡翠檳榔艙', '檳榔', '冰涼 現剖', 'betel', 'tube', '#031004', '#58ff5a', 0x50ff60],
  ['電子福德宮', '福德宮', '有求必應', 'temple', 'holo', '#240804', '#ffc25a', 0xff8a30],
  ['雲端香舖', '香舖', '零碳金紙', 'temple', 'tube', '#160604', '#ff9a40', 0xff7a30],
  ['演算法命理', '命理', '批命 改運', 'temple', 'tube', '#0e0214', '#c878ff', 0xa050ff],
  ['光織坊', '光織', '會發光的衣服', 'wear', 'holo', '#140418', '#ff90f0', 0xff70e0],
  ['變色龍裁縫', '變色龍', '一件百搭', 'wear', 'led', '#020e0c', '#50ffc8', 0x40ffc0],
  ['霓裳 二〇八七', '霓裳', '全息試穿', 'wear', 'tube', '#10020a', '#ff6aa0', 0xff5090],
  ['臉部租借', '租臉', '日租 週租', 'life', 'holo', '#160408', '#ff6070', 0xff5060],
  ['刺青 光纖', '刺青', '預約', 'life', 'tube', '#120206', '#ff3a4c', 0xff3040],
  ['機械寵物店', '寵物', '會撒嬌 不掉毛', 'life', 'holo', '#0a1402', '#b8ff58', 0xa8ff40],
  ['真花 限量', '真花', '每日三朵', 'life', 'tube', '#12040c', '#ffa0c8', 0xff80b8],
  ['老街全像館', '全像館', '證件 遺照', 'life', 'led', '#0a0804', '#ffd870', 0xffc850],
  ['自助洗衣', '洗衣', '超音波 三分鐘', 'life', 'holo', '#02101e', '#58b8ff', 0x50b8ff],
  ['膠囊旅店', '膠囊', '單日 月租', 'stay', 'tube', '#020c14', '#48e8ff', 0x30e0ff],
  ['東門睡眠艙', '睡眠艙', '休息 冬眠', 'stay', 'holo', '#0a0420', '#9a88ff', 0x8a78ff],
  ['迎賓星際飯店', '星際', '有空房', 'stay', 'tube', '#14040a', '#ff6078', 0xff5070],
  ['竹塹重工', '竹塹重工', '機體 晶圓 軌道', 'corp', 'holo', '#1a0804', '#ff9a40', 0xff8a30],
  ['風神能源', '風神能源', '九降風供電', 'corp', 'holo', '#02141c', '#40e8ff', 0x30e0ff],
  ['迎曦集團', '迎曦集團', '城市由我們營運', 'corp', 'holo', '#16021a', '#ff60d0', 0xff40c0],
  ['九降航太', '九降航太', '低軌 每日四班', 'corp', 'holo', '#04081e', '#90a8ff', 0x7a90ff],
];
export const SHOPS: Sign[] = LIST.map(([name, short, small, trade, look, bg, ink, glow], id) => ({ id, name, short, small, trade, look, bg, ink, glow }));
const byTrade = new Map<Trade | null, Sign[]>([[null, SHOPS]]);
for (const s of SHOPS) byTrade.set(s.trade, [...(byTrade.get(s.trade) ?? []), s]);
export const signsOf = (t: Trade | null): Sign[] => byTrade.get(t)!;

/** 大螢幕與全息投影的廣告 */
export const ADS = ['風', '茶', '鯉', '城', '夜', '晶', '雨', '眼'] as const;
