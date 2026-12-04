//+------------------------------------------------------------------+
//|                                 Gold_EMA50_Touch_V29.mq5          |
//|  V29 - 50 EMA TOUCH EVERY TOUCH + LIQ SWEEP                        |
//|  15M 50EMA TOUCH (MAX 3) | 15M SWEEP | SL & TRAIL IN ACCOUNT CURRENCY |
//|  + DAILY PROFIT / LOSS / TRADE CAP LOCKOUT                          |
//+------------------------------------------------------------------+
#property copyright "Gold 50EMA Touch V29"
#property version   "29.00"

#include <Trade\Trade.mqh>
CTrade trade;

// GoldPulse Cloud broadcaster (master -> cloud signal relay)
#include <GoldM1Scalper_Broadcaster.mqh>

// === LOGO ===
input string LogoFile = "GoldV20.bmp";
input int    LogoX    = 10;
input int    LogoY    = 10;
input int    LogoSize = 150;
input bool   ShowLogo = true;

// === RISK - VERY WIDE SL ===
input double LotSize       = 0.01;
input double SL_Dollars    = 50.00;  // Risk per trade in ACCOUNT CURRENCY (USD or ZAR) - converted to exact price distance
input int    MaxSpread     = 80;
input ulong  Magic         = 777777;
input int    MaxOpenTrades = 3;

// === V29 NEW - MAX 3 TOUCHES ON 50 EMA, THEN LOCK ===
input int    InpMaxEMATouches      = 3;     // Entries allowed on Touch 1, 2 and 3. Touch 4+ = locked out.
input double InpTouchResetDistance = 4.00;  // Price must pull this far away from the 50 EMA to reset the counter.

// === V29 NEW - DAILY LIMITS (broker day, resets 00:00) ===
input bool   InpUseDailyLimits    = true;
input double InpDailyProfitTarget = 100.0;  // Account currency. Locks out when realized + floating profit reaches this.
input double InpMaxDailyLoss      = 100.0;  // Account currency. Locks out when the day's loss reaches this.
input int    InpMaxTradesPerDay   = 6;      // Max new entries per broker day.

// === CLOSE DEAD PENDINGS ===
input int    PendingExpiryMinutes = 60;
input double PendingMaxDistance   = 5.00;

// === 50 EMA TOUCH - EVERY TOUCH ===
input bool   TradeEMATouch       = true;
input double EMATouchDistance    = 0.50; // Price within $0.50 of 50 EMA = TOUCH
input double EMAEntryBuffer      = 0.20; // Enter $0.20 above/below EMA
input bool   OnlyTradeBounce     = false;// false = trade EVERY touch, true = only if price bounced off EMA last bar

// === LIQ SWEEP - KEPT ===
input bool   TradeSweep            = true;
input int    SweepLookback         = 20;
input double MinSweepSize          = 0.50;
input double MaxSweepSize          = 5.00;
input double EntryBuffer           = 0.20;
input bool   TradeBullSweep        = true;
input bool   TradeBearSweep        = true;
input bool   RequireCloseBackInside = true;

// === EMA TREND ===
input int    MA50_Period      = 50;
input int    MA200_Period     = 200;
input bool   UseEMATrendFilter = true;
input double TrendTolerance    = 2.00;

// === TRAILING - NEVER UNTIL +100 (ACCOUNT CURRENCY) ===
input double Trail_Start_Profit = 100.00; // Account currency. Trailing only starts at/after this floating profit.
input double Trail_Distance     = 60.00;  // Account currency. Distance behind price once trailing starts.
input double Trail_Tight_At     = 150.00; // Account currency. Switch to the tighter distance at this profit.
input double Trail_Tight        = 30.00;  // Account currency. Tight trailing distance.
input double TrailStep          = 0.10;   // Minimum price improvement before moving the stop again.

//--- internal
const double TOUCH_EXIT_BUFFER = 0.30; // price must leave the touch zone by this much before a new touch counts

int ma50Handle  = INVALID_HANDLE;
int ma200Handle = INVALID_HANDLE;

// touch state
int  g_touchCount   = 0;
int  g_lastEMADir   = 0;
bool g_inTouchZone  = false;

// daily state
datetime g_dayStart    = 0;
bool     g_dailyLocked = false;
string   g_lockReason  = "";
double   g_dayClosed   = 0.0;
double   g_dayFloating = 0.0;
int      g_dayTrades   = 0;

// display cache
double g_price     = 0.0;
double g_ma50      = 0.0;
double g_ma200     = 0.0;
double g_swingHigh = 0.0;
double g_swingLow  = 0.0;
string g_note      = "";

//+------------------------------------------------------------------+
//| LOGO                                                             |
//+------------------------------------------------------------------+
void ShowChartLogo()
{
   if(!ShowLogo) return;
   if(ObjectFind(0, "V29_Logo") < 0)
      ObjectCreate(0, "V29_Logo", OBJ_BITMAP_LABEL, 0, 0, 0);
   ObjectSetString(0, "V29_Logo", OBJPROP_BMPFILE, LogoFile);
   ObjectSetInteger(0, "V29_Logo", OBJPROP_XDISTANCE, LogoX);
   ObjectSetInteger(0, "V29_Logo", OBJPROP_YDISTANCE, LogoY);
   ObjectSetInteger(0, "V29_Logo", OBJPROP_XSIZE, LogoSize);
   ObjectSetInteger(0, "V29_Logo", OBJPROP_YSIZE, LogoSize);
   ObjectSetInteger(0, "V29_Logo", OBJPROP_CORNER, CORNER_LEFT_UPPER);
   ObjectSetInteger(0, "V29_Logo", OBJPROP_BACK, false);
   ObjectSetInteger(0, "V29_Logo", OBJPROP_SELECTABLE, false);
   ObjectSetInteger(0, "V29_Logo", OBJPROP_HIDDEN, true);
   ChartRedraw(0);
}

void RemoveChartLogo()
{
   if(ObjectFind(0, "V29_Logo") >= 0)      ObjectDelete(0, "V29_Logo");
   if(ObjectFind(0, "V28_Logo") >= 0)      ObjectDelete(0, "V28_Logo");
   if(ObjectFind(0, "V29_SwingHigh") >= 0) ObjectDelete(0, "V29_SwingHigh");
   if(ObjectFind(0, "V29_SwingLow") >= 0)  ObjectDelete(0, "V29_SwingLow");
   if(ObjectFind(0, "V29_EMA50") >= 0)     ObjectDelete(0, "V29_EMA50");
   if(ObjectFind(0, "V28_SwingHigh") >= 0) ObjectDelete(0, "V28_SwingHigh");
   if(ObjectFind(0, "V28_SwingLow") >= 0)  ObjectDelete(0, "V28_SwingLow");
   if(ObjectFind(0, "V28_EMA50") >= 0)     ObjectDelete(0, "V28_EMA50");
   ChartRedraw(0);
}

//+------------------------------------------------------------------+
//| INIT / DEINIT                                                    |
//+------------------------------------------------------------------+
int OnInit()
{
   trade.SetExpertMagicNumber(Magic);
   trade.SetTypeFillingBySymbol(_Symbol);

   // Wire this EA into GoldPulse Cloud (master side).
   InpMagic       = (int)Magic;     // align broadcaster filter with this EA's magic
   InpAutoDetect  = true;           // derive ENTRY / CLOSE / TRAIL / BREAKEVEN from deals
   Broadcaster_Init();              // non-fatal: EA keeps trading if webhook not configured
   ma50Handle  = iMA(_Symbol, PERIOD_M15, MA50_Period, 0, MODE_EMA, PRICE_CLOSE);
   ma200Handle = iMA(_Symbol, PERIOD_M15, MA200_Period, 0, MODE_EMA, PRICE_CLOSE);
   if(ma50Handle == INVALID_HANDLE || ma200Handle == INVALID_HANDLE) return(INIT_FAILED);

   g_dayStart    = DayStartOf(TimeCurrent());
   g_dailyLocked = false;
   g_lockReason  = "";
   g_touchCount  = 0;
   g_inTouchZone = false;
   g_lastEMADir  = 0;

   ShowChartLogo();
   Print("V29 STARTED - 50EMA TOUCH MAX ", InpMaxEMATouches, " + SWEEP + DAILY LIMITS. Account currency: ",
         AccountInfoString(ACCOUNT_CURRENCY));
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason)
{
   Broadcaster_Deinit();
   Comment("");
   RemoveChartLogo();
   if(ma50Handle != INVALID_HANDLE)  IndicatorRelease(ma50Handle);
   if(ma200Handle != INVALID_HANDLE) IndicatorRelease(ma200Handle);
}

//+------------------------------------------------------------------+
//| COUNTERS                                                         |
//+------------------------------------------------------------------+
int CountPos()
{
   int c = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong t = PositionGetTicket(i);
      if(t == 0) continue;
      if(!PositionSelectByTicket(t)) continue;
      if(PositionGetString(POSITION_SYMBOL) == _Symbol && (ulong)PositionGetInteger(POSITION_MAGIC) == Magic) c++;
   }
   return c;
}

int CountPending()
{
   int c = 0;
   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      ulong t = OrderGetTicket(i);
      if(t == 0) continue;
      if(!OrderSelect(t)) continue;
      if(OrderGetString(ORDER_SYMBOL) == _Symbol && (ulong)OrderGetInteger(ORDER_MAGIC) == Magic) c++;
   }
   return c;
}

double GetMA(int handle, int shift)
{
   double v[1];
   if(CopyBuffer(handle, 0, shift, 1, v) != 1) return 0;
   return v[0];
}

bool HasPendingNear(double price, double tolerance)
{
   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      ulong t = OrderGetTicket(i);
      if(t == 0) continue;
      if(!OrderSelect(t)) continue;
      if(OrderGetString(ORDER_SYMBOL) != _Symbol) continue;
      if((ulong)OrderGetInteger(ORDER_MAGIC) != Magic) continue;
      double p = OrderGetDouble(ORDER_PRICE_OPEN);
      if(MathAbs(p - price) < tolerance) return true;
   }
   return false;
}

//+------------------------------------------------------------------+
//| MONEY <-> PRICE CONVERSION (works on USD and ZAR accounts)        |
//+------------------------------------------------------------------+
// Account-currency money per 1.0 of price movement, for this lot.
double MoneyPerPriceUnit(double lot, bool isBuy, double refPrice)
{
   double tickSize = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_SIZE);
   if(tickSize <= 0.0) tickSize = _Point;

   // 1) Live broker calculation - already in the account currency.
   double testDist = 100.0 * tickSize;
   double pOpen    = refPrice;
   double pClose   = isBuy ? (refPrice - testDist) : (refPrice + testDist); // adverse move
   double profit   = 0.0;
   if(OrderCalcProfit(isBuy ? ORDER_TYPE_BUY : ORDER_TYPE_SELL, _Symbol, lot, pOpen, pClose, profit))
   {
      if(MathAbs(profit) > 0.0)
         return MathAbs(profit) / testDist;
   }

   // 2) Fallback - tick value is also in the account currency.
   double tickValue = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_VALUE);
   if(tickValue > 0.0)
      return tickValue / tickSize;

   return 0.0;
}

// Price distance (in price units) that equals 'money' of account currency.
double MoneyToPriceDistance(double money, double lot, bool isBuy, double refPrice)
{
   if(money <= 0.0 || lot <= 0.0) return 0.0;
   double perUnit = MoneyPerPriceUnit(lot, isBuy, refPrice);
   if(perUnit <= 0.0) return 0.0;
   return money / perUnit;
}

double MinStopGap()
{
   long stopsLevel = SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL);
   return (double)(stopsLevel + 1) * _Point;
}

// Exact price distance for SL_Dollars (account currency) at this lot.
double SLPriceDistance(double lot, bool isBuy, double refPrice)
{
   double dist = MoneyToPriceDistance(SL_Dollars, lot, isBuy, refPrice);
   if(dist <= 0.0) return 0.0;
   double minGap = MinStopGap();
   if(dist < minGap) dist = minGap;
   return dist;
}

//+------------------------------------------------------------------+
//| SWING LEVELS                                                     |
//+------------------------------------------------------------------+
void GetSwingLevels(double &swingHigh, double &swingLow)
{
   MqlRates rates[];
   int copied = CopyRates(_Symbol, PERIOD_M15, 2, SweepLookback, rates);
   if(copied < SweepLookback) { swingHigh = 0; swingLow = 0; return; }
   swingHigh = rates[0].high;
   swingLow  = rates[0].low;
   for(int i = 0; i < copied; i++)
   {
      if(rates[i].high > swingHigh) swingHigh = rates[i].high;
      if(rates[i].low  < swingLow)  swingLow  = rates[i].low;
   }
}

void CloseDeadPendings(double currentPrice)
{
   datetime now = TimeCurrent();
   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      ulong ticket = OrderGetTicket(i);
      if(ticket == 0) continue;
      if(!OrderSelect(ticket)) continue;
      if(OrderGetString(ORDER_SYMBOL) != _Symbol) continue;
      if((ulong)OrderGetInteger(ORDER_MAGIC) != Magic) continue;
      long type = OrderGetInteger(ORDER_TYPE);
      if(type != ORDER_TYPE_BUY_STOP && type != ORDER_TYPE_SELL_STOP) continue;
      double pendingPrice = OrderGetDouble(ORDER_PRICE_OPEN);
      datetime openTime = (datetime)OrderGetInteger(ORDER_TIME_SETUP);
      long ageSeconds = (long)now - (long)openTime;
      double distance = MathAbs(currentPrice - pendingPrice);
      bool shouldDelete = false;
      string reason = "";
      if(ageSeconds >= PendingExpiryMinutes * 60) { shouldDelete = true; reason = "EXPIRED 60min"; }
      else if(distance > PendingMaxDistance)      { shouldDelete = true; reason = "PRICE MOVED AWAY"; }
      if(shouldDelete)
      {
         Print("V29 CLOSE DEAD @", DoubleToString(pendingPrice, 2), " ", reason);
         trade.OrderDelete(ticket);
      }
   }
}

//+------------------------------------------------------------------+
//| DAILY LIMITS                                                     |
//+------------------------------------------------------------------+
datetime DayStartOf(datetime t)
{
   MqlDateTime dt;
   TimeToStruct(t, dt);
   dt.hour = 0;
   dt.min  = 0;
   dt.sec  = 0;
   return StructToTime(dt);
}

void EnsureDailyState()
{
   datetime today = DayStartOf(TimeCurrent());
   if(today != g_dayStart)
   {
      g_dayStart    = today;
      g_dailyLocked = false;
      g_lockReason  = "";
      g_dayClosed   = 0.0;
      g_dayFloating = 0.0;
      g_dayTrades   = 0;
      g_touchCount  = 0;
      g_inTouchZone = false;
      Print("V29 NEW BROKER DAY - daily limits reset, touch counter reset");
   }
}

void ScanTodayHistory()
{
   g_dayClosed = 0.0;
   g_dayTrades = 0;
   if(!HistorySelect(g_dayStart, TimeCurrent() + 1)) return;
   int total = HistoryDealsTotal();
   for(int i = 0; i < total; i++)
   {
      ulong t = HistoryDealGetTicket(i);
      if(t == 0) continue;
      if(HistoryDealGetString(t, DEAL_SYMBOL) != _Symbol) continue;
      if((ulong)HistoryDealGetInteger(t, DEAL_MAGIC) != Magic) continue;
      g_dayClosed += HistoryDealGetDouble(t, DEAL_PROFIT)
                   + HistoryDealGetDouble(t, DEAL_SWAP)
                   + HistoryDealGetDouble(t, DEAL_COMMISSION);
      if(HistoryDealGetInteger(t, DEAL_ENTRY) == DEAL_ENTRY_IN) g_dayTrades++;
   }
}

double FloatingProfit()
{
   double total = 0.0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) continue;
      if(!PositionSelectByTicket(ticket)) continue;
      if(PositionGetString(POSITION_SYMBOL) != _Symbol) continue;
      if((ulong)PositionGetInteger(POSITION_MAGIC) != Magic) continue;
      total += PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP);
   }
   return total;
}

void UpdateDailyStatus()
{
   ScanTodayHistory();
   g_dayFloating = FloatingProfit();

   if(!InpUseDailyLimits || g_dailyLocked) return;

   double net = g_dayClosed + g_dayFloating;

   if(InpDailyProfitTarget > 0.0 && net >= InpDailyProfitTarget)
   {
      g_dailyLocked = true;
      g_lockReason  = "PROFIT TARGET HIT (" + DoubleToString(net, 2) + ")";
   }
   else if(InpMaxDailyLoss > 0.0 && net <= -InpMaxDailyLoss)
   {
      g_dailyLocked = true;
      g_lockReason  = "MAX DAILY LOSS HIT (" + DoubleToString(net, 2) + ")";
   }
   else if(InpMaxTradesPerDay > 0 && g_dayTrades >= InpMaxTradesPerDay)
   {
      g_dailyLocked = true;
      g_lockReason  = "TRADE CAP REACHED (" + IntegerToString(g_dayTrades) + ")";
   }

   if(g_dailyLocked)
   {
      Print("V29 DAILY LOCKOUT: ", g_lockReason, " - no new trades until next broker day");
      PlaySound("alert.wav");
   }
}

//+------------------------------------------------------------------+
//| TOUCH COUNTER - max 3 touches on the 50 EMA                      |
//+------------------------------------------------------------------+
void UpdateTouchState(double price, double ma50, double ma200)
{
   int dir = 0;
   if(ma50 > ma200)      dir = 1;
   else if(ma50 < ma200) dir = -1;

   // reset when the 50/200 EMA direction flips
   if(dir != 0 && g_lastEMADir != 0 && dir != g_lastEMADir)
   {
      if(g_touchCount > 0)
         Print("V29 touch counter reset - 50/200 EMA direction flipped");
      g_touchCount  = 0;
      g_inTouchZone = false;
   }
   if(dir != 0) g_lastEMADir = dir;

   double dist = MathAbs(price - ma50);

   // reset when price pulls decisively away from the 50 EMA
   if(dist > InpTouchResetDistance)
   {
      if(g_touchCount > 0)
         Print("V29 touch counter reset - price ", DoubleToString(dist, 2), " away from 50 EMA");
      g_touchCount  = 0;
      g_inTouchZone = false;
      return;
   }

   if(dist <= EMATouchDistance)
   {
      if(!g_inTouchZone)
      {
         g_touchCount++;
         g_inTouchZone = true;
         Print("V29 50EMA TOUCH #", g_touchCount, " of ", InpMaxEMATouches);
      }
   }
   else if(dist > EMATouchDistance + TOUCH_EXIT_BUFFER)
   {
      g_inTouchZone = false;
   }
}

//+------------------------------------------------------------------+
//| TRAILING - money based, currency proof, never backwards          |
//+------------------------------------------------------------------+
void ManageTrailingAll()
{
   MqlTick tick;
   if(!SymbolInfoTick(_Symbol, tick)) return;

   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) continue;
      if(!PositionSelectByTicket(ticket)) continue;
      if(PositionGetString(POSITION_SYMBOL) != _Symbol) continue;
      if((ulong)PositionGetInteger(POSITION_MAGIC) != Magic) continue;

      bool   isBuy = (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY);
      double sl    = PositionGetDouble(POSITION_SL);
      double lot   = PositionGetDouble(POSITION_VOLUME);
      double price = isBuy ? tick.bid : tick.ask;

      // Floating profit in ACCOUNT currency - identical logic on USD and ZAR
      double money = PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP);
      if(money < Trail_Start_Profit) continue;

      double distMoney = (money >= Trail_Tight_At) ? Trail_Tight : Trail_Distance;
      double distPrice = MoneyToPriceDistance(distMoney, lot, isBuy, price);
      if(distPrice <= 0.0) continue;

      double minGap = MinStopGap();
      if(distPrice < minGap) distPrice = minGap;

      double newSL = isBuy ? (price - distPrice) : (price + distPrice);
      newSL = NormalizeDouble(newSL, _Digits);

      // monotonic: never move the stop backwards
      if(isBuy)
      {
         if(sl > 0.0 && newSL <= sl + TrailStep) continue;
         if(newSL >= price - minGap) continue;
      }
      else
      {
         if(sl > 0.0 && newSL >= sl - TrailStep) continue;
         if(newSL <= price + minGap) continue;
      }

      if(!trade.PositionModify(ticket, newSL, 0.0))
         Print("V29 trail modify failed ticket=", ticket, " retcode=", trade.ResultRetcode());
      else
         Print("V29 trail moved to ", DoubleToString(newSL, _Digits), " (profit ", DoubleToString(money, 2), " ", AccountInfoString(ACCOUNT_CURRENCY), ")");
   }
}

//+------------------------------------------------------------------+
//| ORDERS                                                           |
//+------------------------------------------------------------------+
bool PlaceBuy(double entryPrice, string comment)
{
   MqlTick tick;
   if(!SymbolInfoTick(_Symbol, tick)) return false;

   double gap = (double)(SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL) + 2) * _Point;
   double buyPrice = NormalizeDouble(entryPrice, _Digits);

   if(HasPendingNear(buyPrice, 1.50)) return false;
   if(buyPrice < tick.ask + gap) return false;

   double slDist = SLPriceDistance(LotSize, true, buyPrice);
   if(slDist <= 0.0)
   {
      Print("V29 cannot convert SL to a price distance - entry skipped");
      return false;
   }
   double buySL = NormalizeDouble(buyPrice - slDist, _Digits);

   if(trade.BuyStop(LotSize, buyPrice, _Symbol, buySL, 0.0, ORDER_TIME_GTC, 0, comment))
   {
      Print("V29 BUY ", comment, " @", buyPrice, " SL=", buySL, " (", DoubleToString(slDist, 2), " price units)");
      return true;
   }
   return false;
}

bool PlaceSell(double entryPrice, string comment)
{
   MqlTick tick;
   if(!SymbolInfoTick(_Symbol, tick)) return false;

   double gap = (double)(SymbolInfoInteger(_Symbol, SYMBOL_TRADE_STOPS_LEVEL) + 2) * _Point;
   double sellPrice = NormalizeDouble(entryPrice, _Digits);

   if(HasPendingNear(sellPrice, 1.50)) return false;
   if(sellPrice > tick.bid - gap) return false;

   double slDist = SLPriceDistance(LotSize, false, sellPrice);
   if(slDist <= 0.0)
   {
      Print("V29 cannot convert SL to a price distance - entry skipped");
      return false;
   }
   double sellSL = NormalizeDouble(sellPrice + slDist, _Digits);

   if(trade.SellStop(LotSize, sellPrice, _Symbol, sellSL, 0.0, ORDER_TIME_GTC, 0, comment))
   {
      Print("V29 SELL ", comment, " @", sellPrice, " SL=", sellSL, " (", DoubleToString(slDist, 2), " price units)");
      return true;
   }
   return false;
}

//+------------------------------------------------------------------+
//| CHART COMMENT                                                    |
//+------------------------------------------------------------------+
void DrawStatus()
{
   string cur = AccountInfoString(ACCOUNT_CURRENCY);
   double net = g_dayClosed + g_dayFloating;

   string touchTxt;
   if(g_touchCount > InpMaxEMATouches)
      touchTxt = IntegerToString(g_touchCount) + "/" + IntegerToString(InpMaxEMATouches) + "  >>> LOCKED - pull away " + DoubleToString(InpTouchResetDistance, 2) + " from EMA to reset";
   else
      touchTxt = IntegerToString(g_touchCount) + "/" + IntegerToString(InpMaxEMATouches);

   string dailyTxt;
   if(!InpUseDailyLimits)
      dailyTxt = "OFF (limits disabled)";
   else if(g_dailyLocked)
      dailyTxt = "LOCKED - " + g_lockReason + " (until 00:00)";
   else
      dailyTxt = "OK - trading allowed";

   string txt = "V29  50EMA TOUCH + SWEEP\n";
   txt += "Touches: " + touchTxt + "\n";
   txt += "Daily P/L: " + cur + " " + DoubleToString(net, 2)
        + "   (closed " + DoubleToString(g_dayClosed, 2)
        + " + floating " + DoubleToString(g_dayFloating, 2) + ")\n";
   txt += "Daily status: " + dailyTxt + "\n";
   txt += "Trades today: " + IntegerToString(g_dayTrades) + "/" + IntegerToString(InpMaxTradesPerDay) + "\n";
   txt += "Open: " + IntegerToString(CountPos()) + "  Pending: " + IntegerToString(CountPending()) + "\n";
   txt += "Price: " + DoubleToString(g_price, 2) + "\n";
   txt += "50 EMA (Yellow): " + DoubleToString(g_ma50, 2) + "  Dist: " + DoubleToString(MathAbs(g_price - g_ma50), 2) + "\n";
   txt += "200 EMA: " + DoubleToString(g_ma200, 2) + "  Trend: " + (g_ma50 > g_ma200 ? "BULL - BUY on Touch" : "BEAR - SELL on Touch") + "\n";
   txt += "Swing High: " + DoubleToString(g_swingHigh, 2) + "  Low: " + DoubleToString(g_swingLow, 2) + "\n";
   txt += "SL " + cur + " " + DoubleToString(SL_Dollars, 2) + " | Trail from " + cur + " " + DoubleToString(Trail_Start_Profit, 2);
   if(g_note != "") txt += "\n" + g_note;

   Comment(txt);
}

void DrawEMA50(double ma50)
{
   if(ObjectFind(0, "V29_EMA50") < 0) ObjectCreate(0, "V29_EMA50", OBJ_HLINE, 0, 0, ma50);
   ObjectSetDouble(0, "V29_EMA50", OBJPROP_PRICE, ma50);
   ObjectSetInteger(0, "V29_EMA50", OBJPROP_COLOR, clrYellow);
   ObjectSetInteger(0, "V29_EMA50", OBJPROP_WIDTH, 2);
}

//+------------------------------------------------------------------+
//| MAIN                                                             |
//+------------------------------------------------------------------+
void OnTick()
{
   g_note = "";

   MqlTick tick;
   if(!SymbolInfoTick(_Symbol, tick)) return;
   double price = tick.bid;

   EnsureDailyState();
   UpdateDailyStatus();
   ManageTrailingAll();

   if(ShowLogo && ObjectFind(0, "V29_Logo") < 0) ShowChartLogo();

   double ma50      = GetMA(ma50Handle, 0); // current 50 EMA - live
   double ma50_prev = GetMA(ma50Handle, 1);
   double ma200     = GetMA(ma200Handle, 1);
   if(ma50 <= 0.0 || ma200 <= 0.0) return;

   g_price = price;
   g_ma50  = ma50;
   g_ma200 = ma200;

   UpdateTouchState(price, ma50, ma200);

   DrawEMA50(ma50);
   CloseDeadPendings(price);

   // ============ LOCKOUT CHECKS ============
   if(g_dailyLocked)
   {
      g_note = "DAILY LIMIT LOCK - NO NEW TRADES TODAY";
      DrawStatus();
      return;
   }
   if(CountPos() + CountPending() >= MaxOpenTrades)
   {
      g_note = "MAX OPEN TRADES (" + IntegerToString(MaxOpenTrades) + ") REACHED";
      DrawStatus();
      return;
   }
   if(SymbolInfoInteger(_Symbol, SYMBOL_SPREAD) > MaxSpread)
   {
      g_note = "SPREAD TOO WIDE (" + IntegerToString(SymbolInfoInteger(_Symbol, SYMBOL_SPREAD)) + ")";
      DrawStatus();
      return;
   }

   // Trend: 50 EMA vs 200 EMA + price vs 50 EMA
   int trend = 0;
   if(price > ma50 + TrendTolerance)      trend = 1;
   else if(price < ma50 - TrendTolerance) trend = -1;
   else                                   trend = (ma50 > ma200) ? 1 : -1;

   // ============ ENGINE 1: 50 EMA TOUCH - EVERY TOUCH, MAX 3 ============
   if(TradeEMATouch)
   {
      double distToEMA = MathAbs(price - ma50);
      bool touched = (distToEMA <= EMATouchDistance);

      // Optional bounce check: last closed candle was further from EMA
      bool bounced = true;
      if(OnlyTradeBounce)
      {
         MqlRates prev[];
         if(CopyRates(_Symbol, PERIOD_M15, 1, 1, prev) == 1)
         {
            double prevDist = MathAbs(prev[0].close - ma50_prev);
            bounced = (prevDist > distToEMA + 0.20);
         }
      }

      if(touched && bounced)
      {
         int emaSignal = 0;
         string emaDesc = "";
         if(ma50 > ma200)      { emaSignal = 1;  emaDesc = "50EMA TOUCH BULL"; }
         else if(ma50 < ma200) { emaSignal = -1; emaDesc = "50EMA TOUCH BEAR"; }
         else
         {
            emaSignal = (price >= ma50) ? 1 : -1;
            emaDesc = "50EMA TOUCH FLAT";
         }

         // Trend filter - loose: only block if really against
         bool allow = true;
         if(UseEMATrendFilter && emaSignal != trend)
         {
            double distToMA = MathAbs(price - ma50);
            if(distToMA > 5.00) allow = false;
         }

         if(g_touchCount > InpMaxEMATouches)
         {
            // Touch 4+ : move is exhausted or choppy - stay out
            g_note = "TOUCH LIMIT REACHED (" + IntegerToString(g_touchCount) + "/" + IntegerToString(InpMaxEMATouches) + ") - NO ENTRY";
            DrawStatus();
            return;
         }

         if(allow)
         {
            bool placed = false;
            if(emaSignal == 1)
            {
               double buyEntry = ma50 + EMAEntryBuffer;
               placed = PlaceBuy(buyEntry, "V29 50EMA BULL");
               if(placed) g_note = "BUY placed - 50EMA TOUCH #" + IntegerToString(g_touchCount);
            }
            else if(emaSignal == -1)
            {
               double sellEntry = ma50 - EMAEntryBuffer;
               placed = PlaceSell(sellEntry, "V29 50EMA BEAR");
               if(placed) g_note = "SELL placed - 50EMA TOUCH #" + IntegerToString(g_touchCount);
            }
            if(placed)
            {
               DrawStatus();
               return; // took EMA trade this tick, don't also take sweep
            }
         }
      }
   }

   // ============ ENGINE 2: LIQ SWEEP ============
   if(!TradeSweep)
   {
      DrawStatus();
      return;
   }

   double swingHigh = 0, swingLow = 0;
   GetSwingLevels(swingHigh, swingLow);
   if(swingHigh == 0 || swingLow == 0)
   {
      DrawStatus();
      return;
   }
   g_swingHigh = swingHigh;
   g_swingLow  = swingLow;

   if(ObjectFind(0, "V29_SwingHigh") < 0) ObjectCreate(0, "V29_SwingHigh", OBJ_HLINE, 0, 0, swingHigh);
   ObjectSetDouble(0, "V29_SwingHigh", OBJPROP_PRICE, swingHigh);
   ObjectSetInteger(0, "V29_SwingHigh", OBJPROP_COLOR, clrRed);
   ObjectSetInteger(0, "V29_SwingHigh", OBJPROP_WIDTH, 1);
   ObjectSetInteger(0, "V29_SwingHigh", OBJPROP_STYLE, STYLE_DOT);

   if(ObjectFind(0, "V29_SwingLow") < 0) ObjectCreate(0, "V29_SwingLow", OBJ_HLINE, 0, 0, swingLow);
   ObjectSetDouble(0, "V29_SwingLow", OBJPROP_PRICE, swingLow);
   ObjectSetInteger(0, "V29_SwingLow", OBJPROP_COLOR, clrLime);
   ObjectSetInteger(0, "V29_SwingLow", OBJPROP_WIDTH, 1);
   ObjectSetInteger(0, "V29_SwingLow", OBJPROP_STYLE, STYLE_DOT);

   MqlRates last[];
   if(CopyRates(_Symbol, PERIOD_M15, 1, 1, last) != 1)
   {
      DrawStatus();
      return;
   }
   double lastHigh  = last[0].high;
   double lastLow   = last[0].low;
   double lastClose = last[0].close;

   int signal = 0;
   string sweepDesc = "";
   double entryLevel = 0;

   if(TradeBullSweep)
   {
      double sweepSize = swingLow - lastLow;
      bool wickedBelow      = (lastLow < swingLow - MinSweepSize);
      bool closedBackInside = (lastClose > swingLow);
      bool notBreakout      = (sweepSize <= MaxSweepSize);
      bool priceBackInside  = (price > swingLow);
      if(wickedBelow && notBreakout && (closedBackInside || (priceBackInside && !RequireCloseBackInside)))
      {
         signal = 1;
         entryLevel = swingLow + EntryBuffer;
         sweepDesc = "BULL SWEEP Low " + DoubleToString(swingLow, 2) + " Wicked " + DoubleToString(sweepSize, 2);
      }
   }
   if(signal == 0 && TradeBearSweep)
   {
      double sweepSize = lastHigh - swingHigh;
      bool wickedAbove      = (lastHigh > swingHigh + MinSweepSize);
      bool closedBackInside = (lastClose < swingHigh);
      bool notBreakout      = (sweepSize <= MaxSweepSize);
      bool priceBackInside  = (price < swingHigh);
      if(wickedAbove && notBreakout && (closedBackInside || (priceBackInside && !RequireCloseBackInside)))
      {
         signal = -1;
         entryLevel = swingHigh - EntryBuffer;
         sweepDesc = "BEAR SWEEP High " + DoubleToString(swingHigh, 2) + " Wicked " + DoubleToString(sweepSize, 2);
      }
   }

   if(signal == 0)
   {
      DrawStatus();
      return;
   }

   if(UseEMATrendFilter && signal != trend)
   {
      double distToMA = MathAbs(price - ma50);
      if(distToMA > 5.00)
      {
         g_note = "SWEEP AGAINST TREND - SKIPPED: " + sweepDesc;
         DrawStatus();
         return;
      }
   }

   if(signal == 1)
   {
      if(PlaceBuy(entryLevel, "V29 BULL SWEEP")) g_note = "BUY placed - BULL SWEEP";
   }
   else if(signal == -1)
   {
      if(PlaceSell(entryLevel, "V29 BEAR SWEEP")) g_note = "SELL placed - BEAR SWEEP";
   }

   DrawStatus();
}

void OnTradeTransaction(const MqlTradeTransaction &trans, const MqlTradeRequest &request, const MqlTradeResult &result)
{
   Broadcaster_OnTradeTransaction(trans);   // relay entries/closes/SL changes to GoldPulse Cloud
   if(trans.type == TRADE_TRANSACTION_DEAL_ADD) UpdateDailyStatus();
}
//+------------------------------------------------------------------+
