/** 招牌：全部是虛構的店名。圖集上半是橫招（4 欄 16 列，4:1），下半是直招（16 欄 4 列，1:4） */
export type Trade = 'food' | 'drink' | 'store' | 'med' | 'tech' | 'moto' | 'game' | 'betel' | 'temple' | 'life' | 'stay';
/** box 燈箱（亮底）、tube 霓虹燈管（暗底）、led 點陣 */
export type Look = 'box' | 'tube' | 'led';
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
  ['風城米粉湯', '米粉湯', '一九八七老灶', 'food', 'box', '#c4301c', '#ffe9b0', 0xff5a30],
  ['阿水貢丸', '貢丸湯', '手打不打烊', 'food', 'tube', '#120608', '#ff5a3c', 0xff4a28],
  ['炊煙牛肉麵', '牛肉麵', '紅燒 清燉', 'food', 'box', '#e08a1a', '#3a0d04', 0xffa030],
  ['城門口鹽酥雞', '鹽酥雞', '現炸', 'food', 'led', '#0a0502', '#ffb02e', 0xffa030],
  ['夜半滷味', '滷味', '凌晨四點收', 'food', 'tube', '#0c0a04', '#ffc23c', 0xffb040],
  ['廟口潤餅', '潤餅', '午後開賣', 'food', 'box', '#f0e3c4', '#a3271a', 0xffd2a0],
  ['合成鰻魚飯', '鰻魚飯', '培養槽直送', 'food', 'tube', '#0a0410', '#ff4fb0', 0xff2a9d],
  ['九降風食堂', '食堂', '定食 晚酌', 'food', 'box', '#15305e', '#ffffff', 0x5a9cff],
  ['霧裡茶行', '茶行', '東方美人', 'drink', 'box', '#0e5b48', '#f6e8bb', 0x35ffb0],
  ['量子手搖', '手搖茶', '半糖 零重力', 'drink', 'tube', '#02101a', '#2fe4ff', 0x18e0ff],
  ['深夜咖啡', '咖啡', '二十四時', 'drink', 'tube', '#0d0806', '#ffb878', 0xffa860],
  ['酒場 迎曦', '酒場', '地下一階', 'drink', 'tube', '#14020c', '#ff3c9c', 0xff2a9d],
  ['晨光豆漿', '豆漿', '燒餅油條', 'food', 'box', '#fff3d6', '#c23a1c', 0xffd2a0],
  ['日日便利', '便利店', '24H', 'store', 'box', '#0b8f86', '#ffffff', 0x40ffe0],
  ['全天超商', '超商', '無人結帳', 'store', 'box', '#f4f6f8', '#1b57c4', 0xcfe4ff],
  ['百貨五金行', '五金', '什麼都有', 'store', 'box', '#f2cf2c', '#1a1a1a', 0xffd84a],
  ['欣和藥局', '藥局', '處方調劑', 'med', 'box', '#f3fbf6', '#0d8a50', 0xa8ffd0],
  ['義體診所', '義體', '關節 神經 眼球', 'med', 'tube', '#021210', '#38ffcf', 0x35ffc8],
  ['明眸光學', '眼鏡', '視網膜校正', 'med', 'box', '#122a66', '#e8f4ff', 0x6aa4ff],
  ['仁心牙醫', '牙醫', '預約制', 'med', 'box', '#e6f6fb', '#147a9c', 0xc0f0ff],
  ['記憶當舖', '當舖', '買賣 抵押', 'life', 'tube', '#120210', '#ff48c8', 0xff30b8],
  ['二手晶片行', '晶片', '收購 維修', 'tech', 'led', '#010a08', '#38ff9a', 0x35ff9a],
  ['竹風電子', '電子', '零件批發', 'tech', 'box', '#101c3c', '#4fd8ff', 0x30b8ff],
  ['資料救援', '救援', '硬碟 腦波', 'tech', 'tube', '#02060f', '#5c9cff', 0x4a88ff],
  ['無人機修理', '無人機', '當日取件', 'tech', 'led', '#0a0410', '#c06aff', 0x9a50ff],
  ['手機包膜', '包膜', '十分鐘', 'tech', 'box', '#e02a7c', '#ffffff', 0xff4a98],
  ['阿榮機車行', '機車行', '電池 輪胎', 'moto', 'box', '#d9371e', '#ffffff', 0xff5038],
  ['磁浮改裝', '改裝', '底盤 懸吊', 'moto', 'tube', '#100604', '#ff8a2a', 0xff8a28],
  ['輪胎倉庫', '輪胎', '補胎', 'moto', 'box', '#f0c81e', '#141414', 0xffd040],
  ['夾娃娃樂園', '夾娃娃', '保證取物', 'game', 'tube', '#14030f', '#ff6ad0', 0xff50c0],
  ['電子遊藝場', '遊藝場', '未滿十八禁止', 'game', 'led', '#08020f', '#ff4adf', 0xe040ff],
  ['虛擬網咖', '網咖', '包廂', 'game', 'tube', '#020a12', '#30d0ff', 0x20c8ff],
  ['檳榔 菸酒', '檳榔', '冰涼', 'betel', 'tube', '#031004', '#58ff5a', 0x50ff60],
  ['雙子星檳榔', '檳榔', '提神', 'betel', 'led', '#0c020a', '#ff5ac8', 0xff40b0],
  ['福德宮', '福德宮', '有求必應', 'temple', 'box', '#8c1410', '#ffd66a', 0xff6a30],
  ['城隍香舖', '香舖', '金紙 香燭', 'temple', 'box', '#a3201a', '#ffe08a', 0xff5a30],
  ['算命擇日', '算命', '演算法批命', 'temple', 'tube', '#0e0214', '#c878ff', 0xa050ff],
  ['家庭理髮', '理髮', '剪髮 染髮', 'life', 'box', '#ece4f6', '#7c2c96', 0xe0b8ff],
  ['自助洗衣', '洗衣', '烘乾', 'life', 'box', '#1c86cc', '#ffffff', 0x50b8ff],
  ['老街照相館', '照相', '證件 全息', 'life', 'tube', '#0a0804', '#ffd870', 0xffc850],
  ['刺青 光纖', '刺青', '預約', 'life', 'tube', '#120206', '#ff3a4c', 0xff3040],
  ['水電行', '水電', '急修', 'life', 'box', '#f4f4f0', '#1c58b0', 0xd0e0ff],
  ['花間集', '花店', '真花', 'life', 'box', '#f6cfe0', '#9c1c58', 0xffa0c8],
  ['房屋租售', '租屋', '套房 膠囊', 'life', 'box', '#ee6a18', '#ffffff', 0xff8030],
  ['東門旅社', '旅社', '休息 住宿', 'stay', 'tube', '#12040a', '#ff5078', 0xff4070],
  ['膠囊旅店', '膠囊', '單日 月租', 'stay', 'tube', '#020c14', '#48e8ff', 0x30e0ff],
  ['迎賓大飯店', '大飯店', '有空房', 'stay', 'box', '#6e1020', '#ffe2a0', 0xff7050],
  ['補習班', '補習班', '升學 程式', 'life', 'box', '#177a4c', '#ffffff', 0x40ffa0],
];
export const SHOPS: Sign[] = LIST.map(([name, short, small, trade, look, bg, ink, glow], id) => ({ id, name, short, small, trade, look, bg, ink, glow }));
const byTrade = new Map<Trade | null, Sign[]>([[null, SHOPS]]);
for (const s of SHOPS) byTrade.set(s.trade, [...(byTrade.get(s.trade) ?? []), s]);
export const signsOf = (t: Trade | null): Sign[] => byTrade.get(t)!;

/** 大螢幕與全息投影的廣告 */
export const ADS = ['風', '茶', '鯉', '城', '夜', '晶', '雨', '眼'] as const;
