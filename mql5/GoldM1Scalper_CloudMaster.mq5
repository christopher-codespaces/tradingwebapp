//+------------------------------------------------------------------+
//|                                  GoldM1Scalper_CloudMaster.mq5   |
//|       Gold M1 Momentum & Breakout Scalper — Cloud Master         |
//|       Client: Sanele Biyela                                      |
//|                                                                  |
//|  Same strategy as GoldM1Scalper (bug-fixed bar indexing, SL      |
//|  derived from the final entry price) with three upgrades:        |
//|                                                                  |
//|   1. London / New York session filter (broker time).             |
//|   2. 50-EMA trend direction gate (buy stops above, sell below).  |
//|   3. Built-in GoldPulse broadcaster:                             |
//|        - POST /api/webhook/bot-heartbeat  every M1 close          |
//|        - POST /api/webhook/master-signal  ENTRY / TRAIL_SL /      |
//|          BREAKEVEN / CLOSE                                        |
//|        - POST /api/webhook/journal       plain-English trader      |
//|          journal (batched skips, instant key events)               |
//|                                                                  |
//|  Self-contained: no include files beyond the standard library.   |
//|  Every network failure is logged and queued; trading never waits |
//|  on the webhook.                                                 |
//+------------------------------------------------------------------+
#property copyright   "Cape Neto Solutions"
#property version     "2.00"
#property strict
#property description "GoldM1Scalper with session + EMA filters and GoldPulse cloud broadcasting."

#include <Trade/Trade.mqh>

//============================= INPUTS ==============================
input group "Risk & daily guards"
input double   InpRiskPercent            = 0.75;     // Risk per trade (% of balance)
input int      InpMaxTradesPerDay        = 2;        // Max completed trades per day
input double   InpDailyProfitTargetUSD   = 30.0;     // Daily profit target (USD) -> stop for day
input double   InpMaxDailyLossUSD        = 25.0;     // Daily max loss (USD) -> stop for day
input int      InpMaxSpreadPoints        = 70;       // Max spread in points

input group "Session filter (broker time)"
input bool     InpUseSessionFilter       = true;     // Trade only inside the session window
input int      InpSessionStartHour       = 8;        // Session start hour (broker time, 0-23)
input int      InpSessionEndHour         = 21;       // Session end hour (exclusive, 0-23)

input group "Trend filter"
input bool     InpUseEmaTrend            = true;     // Only arm with the 50-EMA direction
input int      InpEmaPeriod              = 50;       // EMA period (M1)

input group "Setup"
input double   InpMinATRMult             = 1.2;      // Min ATR multiplier for momentum
input double   InpMinVolMult             = 1.1;      // Min tick-volume multiplier
input bool     InpUsePendingStopOrders   = true;     // Use pending BUY/SELL STOP orders
input int      InpPendingExpireBars      = 3;        // Pending order expiry (M1 bars)
input int      InpInitialSLPoints        = 120;      // Initial SL distance (points)
input int      InpBreakevenTriggerPts    = 40;       // BE trigger profit (points)
input int      InpBreakevenLockPts       = 10;       // BE lock profit (points)
input int      InpTrailDistancePts       = 50;       // Trailing distance (points)
input int      InpATRPeriod              = 14;       // ATR period
input int      InpVolAvgBars             = 20;       // Tick volume average bars
input int      InpMicroLookback          = 5;        // Micro high/low lookback bars
input int      InpBufferPoints           = 5;        // Stop order price buffer (points)
input int      InpBodyPctMin             = 50;       // Min body % of range for displacement
input long     InpMagic                  = 20261201; // Magic number
input string   InpJournalPrefix          = "GoldM1Scalper_Journal_"; // Journal file prefix

input group "GoldPulse cloud"
input bool     InpCloudEnabled           = true;     // Broadcast signals + heartbeat
input string   InpCloudBaseUrl           = "https://your-app.vercel.app"; // App origin (no path)
input string   InpMasterSecret           = "";       // X-MASTER-SECRET (min 16 chars)
input bool     InpUseHmac                = false;    // Send HMAC signature instead of the raw secret
input int      InpCloudTimeoutMs         = 3000;     // WebRequest timeout (ms)
input int      InpCloudRetries           = 2;        // Immediate retries before queueing
input int      InpMinTrailStep           = 20;       // Min SL improvement (points) before broadcasting TRAIL_SL
input int      InpHistorySyncDays        = 30;       // History sync window (days back from today)
input int      InpHistorySyncMax         = 200;      // Max closed trades to sync on start-up
input bool     InpVerboseLog             = true;     // Print every send/failure

input group "Trader journal streaming"
input bool     InpJournalCloudEnabled    = true;     // Stream decisions to the web journal
input int      InpJournalBatchSize       = 8;        // Buffer size before a batch is posted
input int      InpJournalSkipRepeatSeconds = 300;    // Re-send an unchanged skip reason (seconds)

//============================= GLOBALS ==============================
CTrade   trade;
int      atrHandle = INVALID_HANDLE;
int      emaHandle = INVALID_HANDLE;
double   atrBuf[];
long     volBuf[];
double   highBuf[], lowBuf[], openBuf[], closeBuf[];

int      g_tradesToday   = 0;
double   g_dailyProfit   = 0.0;
bool     g_hadPosition   = false;
string   g_journalPath   = "";
string   g_symbol        = "";

datetime g_lastHeartbeatBar = 0;
datetime g_lastAttemptBar   = 0;

// Broadcaster state
bool     g_cloudReady    = false;
string   g_cloudQueueUrl[];
string   g_cloudQueueBody[];
int      g_cloudQueueCount = 0;
long     g_sequence        = 0;
ulong    g_lastSlTicket    = 0;
double   g_lastSlSent      = 0.0;

// Journal buffer + skip/lock throttles
string   g_journalEntries[];
int      g_journalCount      = 0;
string   g_lastSkipReason    = "";
datetime g_lastSkipPostTime  = 0;
string   g_lastLockReason    = "";
datetime g_lastLockPostTime  = 0;

//============================= HELPERS ==============================
void Journal(string msg)
{
   if(g_journalPath == "") return;
   int h = FileOpen(g_journalPath, FILE_TXT|FILE_READ|FILE_WRITE|FILE_ANSI);
   if(h == INVALID_HANDLE) return;
   FileSeek(h, 0, SEEK_END);
   string line = TimeToString(TimeCurrent(), TIME_DATE|TIME_SECONDS) + "  " + msg + "\r\n";
   FileWriteString(h, line);
   FileClose(h);
}

string Px(const double price)
{
   int digits = (int)SymbolInfoInteger(g_symbol, SYMBOL_DIGITS);
   if(digits <= 0) digits = _Digits;
   return DoubleToString(price, digits);
}

string Money(const double value)
{
   return DoubleToString(value, 2);
}

string Two(const int value)
{
   return StringFormat("%02d", value);
}

double GetTickValue()
{
   double tv = SymbolInfoDouble(g_symbol, SYMBOL_TRADE_TICK_VALUE_LOSS);
   if(tv <= 0) tv = SymbolInfoDouble(g_symbol, SYMBOL_TRADE_TICK_VALUE);
   if(tv <= 0) tv = SymbolInfoDouble(g_symbol, SYMBOL_TRADE_TICK_VALUE_PROFIT);
   return tv;
}

double GetTickSize()
{
   double ts = SymbolInfoDouble(g_symbol, SYMBOL_TRADE_TICK_SIZE);
   if(ts <= 0) ts = SymbolInfoDouble(g_symbol, SYMBOL_POINT);
   return ts;
}

double CalcLots(const double slPoints)
{
   double balance = AccountInfoDouble(ACCOUNT_BALANCE);
   double riskMoney = balance * (InpRiskPercent / 100.0);
   double tickSize = GetTickSize();
   double tickValue = GetTickValue();
   if(tickSize <= 0 || tickValue <= 0 || slPoints <= 0) return 0.0;
   double slPrice = slPoints * SymbolInfoDouble(g_symbol, SYMBOL_POINT);
   double ticks = slPrice / tickSize;
   double moneyPerLot = ticks * tickValue;
   if(moneyPerLot <= 0) return 0.0;
   double lots = riskMoney / moneyPerLot;
   double step = SymbolInfoDouble(g_symbol, SYMBOL_VOLUME_STEP);
   double minLot = SymbolInfoDouble(g_symbol, SYMBOL_VOLUME_MIN);
   double maxLot = SymbolInfoDouble(g_symbol, SYMBOL_VOLUME_MAX);
   if(step > 0) lots = MathFloor(lots / step) * step;
   if(lots < minLot) lots = 0.0;
   if(lots > maxLot) lots = maxLot;
   if(lots > 10.0) lots = 10.0;
   return lots;
}

void RecomputeDaily()
{
   datetime now = TimeCurrent();
   MqlDateTime dt;
   TimeToStruct(now, dt);
   dt.hour = 0; dt.min = 0; dt.sec = 0;
   datetime dayStart = StructToTime(dt);

   HistorySelect(dayStart, now);
   g_tradesToday = 0;
   g_dailyProfit = 0.0;

   int total = HistoryDealsTotal();
   for(int i = 0; i < total; i++)
   {
      ulong ticket = HistoryDealGetTicket(i);
      if(ticket == 0) continue;
      if((long)HistoryDealGetInteger(ticket, DEAL_MAGIC) != InpMagic) continue;
      if(HistoryDealGetString(ticket, DEAL_SYMBOL) != g_symbol) continue;
      int entry = (int)HistoryDealGetInteger(ticket, DEAL_ENTRY);
      if(entry == DEAL_ENTRY_OUT || entry == DEAL_ENTRY_INOUT)
      {
         g_tradesToday++;
         g_dailyProfit += HistoryDealGetDouble(ticket, DEAL_PROFIT)
                        + HistoryDealGetDouble(ticket, DEAL_SWAP)
                        + HistoryDealGetDouble(ticket, DEAL_COMMISSION);
      }
   }
}

bool DailyLocked()
{
   RecomputeDaily();
   if(g_tradesToday >= InpMaxTradesPerDay) return true;
   if(g_dailyProfit >= InpDailyProfitTargetUSD) return true;
   if(g_dailyProfit <= -InpMaxDailyLossUSD) return true;
   return false;
}

bool SpreadOK()
{
   int sp = (int)SymbolInfoInteger(g_symbol, SYMBOL_SPREAD);
   return (sp <= InpMaxSpreadPoints);
}

bool InSession()
{
   if(!InpUseSessionFilter) return true;
   if(InpSessionStartHour == InpSessionEndHour) return true;

   MqlDateTime dt;
   TimeToStruct(TimeCurrent(), dt);
   int hour = dt.hour;

   if(InpSessionStartHour < InpSessionEndHour)
      return (hour >= InpSessionStartHour && hour < InpSessionEndHour);
   return (hour >= InpSessionStartHour || hour < InpSessionEndHour);
}

// CopyHigh/Low/Open/Close/TickVolume/CopyBuffer fill arrays oldest → newest:
// shift 0 is the CURRENT bar, so read with size-1-shift.
int BarIndex(const double &arr[], const int shift) { return ArraySize(arr) - 1 - shift; }
int BarIndex(const long &arr[], const int shift)   { return ArraySize(arr) - 1 - shift; }

bool EmaValue(double &value)
{
   if(emaHandle == INVALID_HANDLE) return false;
   double buffer[];
   if(CopyBuffer(emaHandle, 0, 1, 1, buffer) < 1) return false;
   value = buffer[0];
   return true;
}

bool MomentumFilterOK(int &dir, string &skipKey, string &skipText)
{
   dir = 0;
   skipKey = "";
   skipText = "";

   int need = InpMicroLookback + InpVolAvgBars + 5;
   int minBars = InpMicroLookback + InpVolAvgBars + 2;
   bool copied = CopyHigh(g_symbol, PERIOD_M1, 0, need, highBuf) >= minBars
              && CopyLow(g_symbol, PERIOD_M1, 0, need, lowBuf) >= minBars
              && CopyOpen(g_symbol, PERIOD_M1, 0, need, openBuf) >= minBars
              && CopyClose(g_symbol, PERIOD_M1, 0, need, closeBuf) >= minBars
              && CopyTickVolume(g_symbol, PERIOD_M1, 0, need, volBuf) >= minBars
              && CopyBuffer(atrHandle, 0, 0, need, atrBuf) >= minBars;
   if(!copied)
   {
      skipKey = "warmup";
      skipText = "Skipped: not enough fresh M1 history yet — still warming up";
      return false;
   }

   int iH = BarIndex(highBuf, 1);
   int iL = BarIndex(lowBuf, 1);
   int iO = BarIndex(openBuf, 1);
   int iC = BarIndex(closeBuf, 1);
   int iV = BarIndex(volBuf, 1);
   if(iH < 1 || iL < 1 || iO < 1 || iC < 1 || iV < 1)
   {
      skipKey = "warmup";
      skipText = "Skipped: not enough fresh M1 history yet — still warming up";
      return false;
   }

   double point = SymbolInfoDouble(g_symbol, SYMBOL_POINT);
   if(point <= 0) point = _Point;

   double range = highBuf[iH] - lowBuf[iL];
   if(range <= 0)
   {
      skipKey = "no-range";
      skipText = "Skipped M1 bar: no range — the candle opened and closed flat";
      return false;
   }

   double atr = atrBuf[BarIndex(atrBuf, 1)];
   if(atr <= 0)
   {
      skipKey = "no-atr";
      skipText = "Skipped M1 bar: ATR is unavailable, so risk sizing is unsafe";
      return false;
   }
   if(range < InpMinATRMult * atr)
   {
      skipKey = "small-range";
      skipText = "Skipped M1 bar: range " + DoubleToString(range / point, 0) + " pts is under " +
                 DoubleToString(InpMinATRMult, 1) + "x ATR (" + DoubleToString(atr / point, 0) +
                 " pts) — no real momentum";
      return false;
   }

   long sumVol = 0;
   for(int i = 2; i < 2 + InpVolAvgBars; i++) sumVol += volBuf[BarIndex(volBuf, i)];
   double avgVol = (double)sumVol / (double)InpVolAvgBars;
   if(avgVol <= 0)
   {
      skipKey = "no-volume";
      skipText = "Skipped M1 bar: tick-volume average is unavailable";
      return false;
   }

   double volRatio = (double)volBuf[iV] / avgVol;
   if(volRatio < InpMinVolMult)
   {
      skipKey = "low-volume";
      skipText = "Skipped M1 bar: low volume (" + DoubleToString(volRatio, 2) +
                 "x avg) — avoided choppy sideways market";
      return false;
   }

   double body = MathAbs(closeBuf[iC] - openBuf[iO]);
   if(body < (InpBodyPctMin / 100.0) * range)
   {
      skipKey = "weak-body";
      skipText = "Skipped M1 bar: body only " +
                 IntegerToString((int)MathRound(100.0 * body / range)) +
                 "% of the range — an indecision candle, not displacement";
      return false;
   }

   if(closeBuf[iC] > openBuf[iO]) dir = 1;
   else if(closeBuf[iC] < openBuf[iO]) dir = -1;
   else
   {
      skipKey = "doji";
      skipText = "Skipped M1 bar: close matched the open — no directional conviction";
      return false;
   }

   return true;
}

double MicroHigh()
{
   double mx = highBuf[BarIndex(highBuf, 1)];
   for(int i = 1; i <= InpMicroLookback; i++)
   {
      double v = highBuf[BarIndex(highBuf, i)];
      if(v > mx) mx = v;
   }
   return mx;
}

double MicroLow()
{
   double mn = lowBuf[BarIndex(lowBuf, 1)];
   for(int i = 1; i <= InpMicroLookback; i++)
   {
      double v = lowBuf[BarIndex(lowBuf, i)];
      if(v < mn) mn = v;
   }
   return mn;
}

void CancelAllPending()
{
   int total = OrdersTotal();
   for(int i = total - 1; i >= 0; i--)
   {
      ulong ticket = OrderGetTicket(i);
      if(OrderGetString(ORDER_SYMBOL) != g_symbol) continue;
      if((long)OrderGetInteger(ORDER_MAGIC) != InpMagic) continue;
      trade.OrderDelete(ticket);
   }
}

int CountOurPositions()
{
   int count = 0;
   for(int i = 0; i < PositionsTotal(); i++)
   {
      ulong ticket = PositionGetTicket(i);
      if(!PositionSelectByTicket(ticket)) continue;
      if(PositionGetString(POSITION_SYMBOL) != g_symbol) continue;
      if((long)PositionGetInteger(POSITION_MAGIC) != InpMagic) continue;
      count++;
   }
   return count;
}

//============================= CLOUD BROADCASTER ==============================
string Cloud_TrimSlash(const string value)
{
   string result = value;
   while(StringLen(result) > 0 && StringSubstr(result, StringLen(result) - 1, 1) == "/")
      result = StringSubstr(result, 0, StringLen(result) - 1);
   return result;
}

string Cloud_SignalUrl()    { return Cloud_TrimSlash(InpCloudBaseUrl) + "/api/webhook/master-signal"; }
string Cloud_HeartbeatUrl() { return Cloud_TrimSlash(InpCloudBaseUrl) + "/api/webhook/bot-heartbeat"; }
string Cloud_SyncHistoryUrl() { return Cloud_TrimSlash(InpCloudBaseUrl) + "/api/webhook/sync-history"; }
string Cloud_JournalUrl()  { return Cloud_TrimSlash(InpCloudBaseUrl) + "/api/webhook/journal"; }

string Cloud_JsonEscape(const string value)
{
   string out = value;
   StringReplace(out, "\\", "\\\\");
   StringReplace(out, "\"", "\\\"");
   StringReplace(out, "\n", "\\n");
   StringReplace(out, "\r", "\\r");
   StringReplace(out, "\t", "\\t");
   return out;
}

string Cloud_NowMs()
{
   // UTC milliseconds: the server compares this against its own clock for
   // ENTRY freshness and heartbeat staleness.
   return IntegerToString((long)TimeGMT() * 1000);
}

void Cloud_Log(const string message)
{
   if(InpVerboseLog) Print("[Cloud] ", message);
}

bool Cloud_Tradable()
{
   if(!InpCloudEnabled) return false;
   if(!g_cloudReady) return false;
   if(MQLInfoInteger(MQL_TESTER) || MQLInfoInteger(MQL_OPTIMIZATION)) return false;
   return true;
}

string Cloud_BytesToHex(const uchar &data[])
{
   string hex = "";
   int len = ArraySize(data);
   for(int i = 0; i < len; i++)
      hex += StringFormat("%02x", data[i]);
   return hex;
}

string Cloud_Hmac(const string timestamp, const string body)
{
   string payload = timestamp + "." + body;
   uchar source[], key[], digest[];
   int sourceLen = StringLen(payload);
   int keyLen = StringLen(InpMasterSecret);
   if(sourceLen <= 0 || keyLen <= 0) return "";
   StringToCharArray(payload, source, 0, sourceLen, CP_UTF8);
   StringToCharArray(InpMasterSecret, key, 0, keyLen, CP_UTF8);
   if(CryptEncode(CRYPT_HASH_SHA256, source, key, digest) <= 0)
   {
      Cloud_Log("HMAC failed, GetLastError=" + IntegerToString(GetLastError()));
      return "";
   }
   return Cloud_BytesToHex(digest);
}

void Cloud_QueuePush(const string url, const string body)
{
   if(g_cloudQueueCount >= 60)
   {
      for(int i = 1; i < g_cloudQueueCount; i++)
      {
         g_cloudQueueUrl[i - 1] = g_cloudQueueUrl[i];
         g_cloudQueueBody[i - 1] = g_cloudQueueBody[i];
      }
      g_cloudQueueCount--;
   }
   ArrayResize(g_cloudQueueUrl, g_cloudQueueCount + 1);
   ArrayResize(g_cloudQueueBody, g_cloudQueueCount + 1);
   g_cloudQueueUrl[g_cloudQueueCount] = url;
   g_cloudQueueBody[g_cloudQueueCount] = body;
   g_cloudQueueCount++;
   Cloud_Log("queued payload (" + IntegerToString(g_cloudQueueCount) + " pending)");
}

int Cloud_Post(const string url, const string body)
{
   if(!Cloud_Tradable()) return -1;

   string timestamp = Cloud_NowMs();
   string headers = "Content-Type: application/json\r\n";

   if(InpUseHmac)
   {
      string signature = Cloud_Hmac(timestamp, body);
      if(signature == "") return -1;
      headers += "X-MASTER-TIMESTAMP: " + timestamp + "\r\n";
      headers += "X-MASTER-SIGNATURE: " + signature + "\r\n";
   }
   else
   {
      headers += "X-MASTER-SECRET: " + InpMasterSecret + "\r\n";
   }

   char post[], result[];
   string resultHeaders = "";
   StringToCharArray(body, post, 0, StringLen(body), CP_UTF8);

   ResetLastError();
   int status = WebRequest("POST", url, headers, InpCloudTimeoutMs, post, result, resultHeaders);

   if(status == -1)
   {
      int errorCode = GetLastError();
      if(errorCode == 4060)
         Cloud_Log("WebRequest blocked (4060): add " + Cloud_TrimSlash(InpCloudBaseUrl) +
                   " under Tools > Options > Expert Advisors > Allow WebRequest for listed URL");
      else
         Cloud_Log("transport error, GetLastError=" + IntegerToString(errorCode));
      return -1;
   }

   if(status >= 400)
   {
      string response = CharArrayToString(result, 0, WHOLE_ARRAY, CP_UTF8);
      Cloud_Log("HTTP " + IntegerToString(status) + ": " + response);
   }
   return status;
}

bool Cloud_Send(const string url, const string body)
{
   if(!Cloud_Tradable()) return false;

   int attempts = MathMax(1, InpCloudRetries + 1);
   for(int attempt = 1; attempt <= attempts; attempt++)
   {
      int status = Cloud_Post(url, body);
      if(status >= 200 && status < 300)
      {
         Cloud_Log("sent (" + IntegerToString(status) + ")");
         return true;
      }

      bool definitive = (status >= 400 && status < 500 && status != 408 && status != 429);
      if(definitive)
      {
         Cloud_Log("rejected by server (" + IntegerToString(status) + "), not retrying");
         return false;
      }
      if(attempt < attempts) Sleep(120 * attempt);
   }

   Cloud_QueuePush(url, body);
   return false;
}

void Cloud_FlushQueue()
{
   if(g_cloudQueueCount == 0 || !Cloud_Tradable()) return;

   int pending = g_cloudQueueCount;
   for(int i = 0; i < pending; i++)
   {
      if(g_cloudQueueCount == 0) break;

      string url = g_cloudQueueUrl[0];
      string body = g_cloudQueueBody[0];
      for(int j = 1; j < g_cloudQueueCount; j++)
      {
         g_cloudQueueUrl[j - 1] = g_cloudQueueUrl[j];
         g_cloudQueueBody[j - 1] = g_cloudQueueBody[j];
      }
      g_cloudQueueCount--;

      int status = Cloud_Post(url, body);
      if(status >= 200 && status < 300)
      {
         Cloud_Log("queued payload delivered");
         continue;
      }
      Cloud_QueuePush(url, body);
      break;
   }
}

//--- State machine ---------------------------------------------------
void ResolveState(string &state, string &reason, int &openPositions, double &floating)
{
   state = "SCANNING";
   reason = "Watching " + g_symbol + " M1 momentum";
   openPositions = 0;
   floating = 0.0;

   // Open master position?
   for(int i = 0; i < PositionsTotal(); i++)
   {
      ulong ticket = PositionGetTicket(i);
      if(!PositionSelectByTicket(ticket)) continue;
      if(PositionGetString(POSITION_SYMBOL) != g_symbol) continue;
      if((long)PositionGetInteger(POSITION_MAGIC) != InpMagic) continue;

      openPositions++;
      floating += PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP);
      string side = (ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY ? "BUY" : "SELL";
      state = "IN_TRADE";
      reason = "Managing " + side + " " + DoubleToString(PositionGetDouble(POSITION_VOLUME), 2) +
               " lots @ " + Px(PositionGetDouble(POSITION_PRICE_OPEN)) +
               " (floating " + Money(floating) + ")";
      return;
   }

   RecomputeDaily();

   if(DailyLocked())
   {
      state = "DAILY_LOCKED";
      if(g_tradesToday >= InpMaxTradesPerDay)
         reason = "Daily limit reached (" + IntegerToString(g_tradesToday) + "/" + IntegerToString(InpMaxTradesPerDay) + ")";
      else if(g_dailyProfit >= InpDailyProfitTargetUSD)
         reason = "Daily profit target reached (" + Money(g_dailyProfit) + ") — done for the day";
      else
         reason = "Daily max loss reached (" + Money(g_dailyProfit) + ") — done for the day";
      return;
   }

   if(!InSession())
   {
      MqlDateTime dt;
      TimeToStruct(TimeCurrent(), dt);
      state = "OUTSIDE_SESSION";
      reason = "Waiting for London/New York session " + Two(InpSessionStartHour) + ":00-" +
               Two(InpSessionEndHour) + ":00 broker time (now " + Two(dt.hour) + ":" + Two(dt.min) + ")";
      return;
   }

   if(InpUseEmaTrend)
   {
      double ema = 0.0;
      double bid = SymbolInfoDouble(g_symbol, SYMBOL_BID);
      if(EmaValue(ema) && ema > 0.0)
      {
         string sideText = (bid > ema) ? "buy" : "sell";
         string band = (bid > ema) ? "above" : "below";
         reason = "Watching " + g_symbol + " M1 momentum (" + band + " " +
                  IntegerToString(InpEmaPeriod) + "-EMA, " + sideText + " side armed)";
      }
   }
}

void ComputeAllTimeStats(int &total, int &wins, double &winRate, double &profitFactor,
                         double &netProfit, double &maxDrawdown)
{
   total = 0; wins = 0; winRate = 0.0; profitFactor = 0.0; netProfit = 0.0; maxDrawdown = 0.0;

   if(!HistorySelect(0, TimeCurrent())) return;

   double grossProfit = 0.0;
   double grossLoss = 0.0;
   double cumulative = 0.0;
   double peak = 0.0;
   int deals = HistoryDealsTotal();

   for(int i = 0; i < deals; i++)
   {
      ulong ticket = HistoryDealGetTicket(i);
      if(ticket == 0) continue;
      if((long)HistoryDealGetInteger(ticket, DEAL_MAGIC) != InpMagic) continue;
      if(HistoryDealGetString(ticket, DEAL_SYMBOL) != g_symbol) continue;
      int entry = (int)HistoryDealGetInteger(ticket, DEAL_ENTRY);
      if(entry != DEAL_ENTRY_OUT && entry != DEAL_ENTRY_INOUT) continue;

      double profit = HistoryDealGetDouble(ticket, DEAL_PROFIT)
                    + HistoryDealGetDouble(ticket, DEAL_SWAP)
                    + HistoryDealGetDouble(ticket, DEAL_COMMISSION);

      total++;
      if(profit > 0) { wins++; grossProfit += profit; }
      else if(profit < 0) grossLoss += -profit;

      netProfit += profit;
      cumulative += profit;
      if(cumulative > peak) peak = cumulative;
      if(peak - cumulative > maxDrawdown) maxDrawdown = peak - cumulative;
   }

   if(total > 0) winRate = 100.0 * (double)wins / (double)total;
   if(grossLoss > 0) profitFactor = grossProfit / grossLoss;
   else if(grossProfit > 0) profitFactor = 99.99;
}

string Cloud_BuildSignal(const string eventType, const ulong ticket, const string side,
                         const double price, const double sl, const double tp, const double lots)
{
   g_sequence++;
   string signalId = IntegerToString((long)ticket) + ":" + eventType + ":" + IntegerToString(g_sequence);
   double equity = AccountInfoDouble(ACCOUNT_EQUITY);

   string body = "{";
   body += "\"signal_id\":\"" + Cloud_JsonEscape(signalId) + "\",";
   body += "\"event\":\"" + eventType + "\",";
   body += "\"master_ticket\":" + IntegerToString((long)ticket) + ",";
   body += "\"symbol\":\"" + Cloud_JsonEscape(g_symbol) + "\",";
   body += "\"side\":\"" + side + "\",";
   body += "\"price\":" + Px(price) + ",";
   body += "\"sl\":" + Px(sl) + ",";
   body += "\"tp\":" + Px(tp) + ",";
   body += "\"lots\":" + DoubleToString(lots, 2) + ",";
   body += "\"master_equity\":" + Money(equity) + ",";
   body += "\"ts\":" + Cloud_NowMs();
   body += "}";
   return body;
}

//----- Live levels for the web chart (bid/ask, EMA, armed stops, open trade) -----
void Cloud_MarketSnapshot(double &bid, double &ask, double &ema, string &bias)
{
   bid = SymbolInfoDouble(g_symbol, SYMBOL_BID);
   ask = SymbolInfoDouble(g_symbol, SYMBOL_ASK);
   ema = 0.0;
   double value = 0.0;
   if(EmaValue(value) && value > 0.0) ema = value;
   bias = "";
   if(ema > 0.0 && bid > 0.0)
      bias = (bid > ema) ? "BULLISH" : "BEARISH";
}

void Cloud_ArmedStops(double &buyStop, double &sellStop)
{
   buyStop = 0.0;
   sellStop = 0.0;
   int total = OrdersTotal();
   for(int i = 0; i < total; i++)
   {
      ulong ticket = OrderGetTicket(i);
      if(ticket == 0) continue;
      if(OrderGetString(ORDER_SYMBOL) != g_symbol) continue;
      if((long)OrderGetInteger(ORDER_MAGIC) != InpMagic) continue;
      ENUM_ORDER_TYPE type = (ENUM_ORDER_TYPE)OrderGetInteger(ORDER_TYPE);
      double price = OrderGetDouble(ORDER_PRICE_OPEN);
      if(type == ORDER_TYPE_BUY_STOP) buyStop = price;
      else if(type == ORDER_TYPE_SELL_STOP) sellStop = price;
   }
}

void Cloud_ActiveTrade(string &side, double &entry, double &sl)
{
   side = "";
   entry = 0.0;
   sl = 0.0;
   int total = PositionsTotal();
   for(int i = 0; i < total; i++)
   {
      ulong ticket = PositionGetTicket(i);
      if(!PositionSelectByTicket(ticket)) continue;
      if(PositionGetString(POSITION_SYMBOL) != g_symbol) continue;
      if((long)PositionGetInteger(POSITION_MAGIC) != InpMagic) continue;
      side = (ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY ? "BUY" : "SELL";
      entry = PositionGetDouble(POSITION_PRICE_OPEN);
      sl = PositionGetDouble(POSITION_SL);
      return;
   }
}

string Cloud_LevelValue(const double value)
{
   if(value <= 0.0) return "null";
   return Px(value);
}

string Cloud_BuildHeartbeat(const string eventType, const string message)
{
   string state = "SCANNING";
   string reason = "";
   int openPositions = 0;
   double floating = 0.0;
   ResolveState(state, reason, openPositions, floating);

   // Levels the web app plots on the bot vision chart.
   double bid = 0.0, ask = 0.0, ema = 0.0;
   string bias = "";
   Cloud_MarketSnapshot(bid, ask, ema, bias);
   double armedBuy = 0.0, armedSell = 0.0;
   Cloud_ArmedStops(armedBuy, armedSell);
   string activeSide = "";
   double activeEntry = 0.0, activeSl = 0.0;
   Cloud_ActiveTrade(activeSide, activeEntry, activeSl);

   int total = 0, wins = 0;
   double winRate = 0.0, profitFactor = 0.0, netProfit = 0.0, maxDrawdown = 0.0;
   ComputeAllTimeStats(total, wins, winRate, profitFactor, netProfit, maxDrawdown);

   string body = "{";
   body += "\"account_number\":\"" + IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN)) + "\",";
   body += "\"balance\":" + Money(AccountInfoDouble(ACCOUNT_BALANCE)) + ",";
   body += "\"equity\":" + Money(AccountInfoDouble(ACCOUNT_EQUITY)) + ",";
   body += "\"floating_pnl\":" + Money(floating) + ",";
   body += "\"bot_state\":\"" + state + "\",";
   body += "\"state_reason\":\"" + Cloud_JsonEscape(reason) + "\",";
   body += "\"daily_trades_used\":" + IntegerToString(g_tradesToday) + ",";
   body += "\"max_trades_per_day\":" + IntegerToString(InpMaxTradesPerDay) + ",";
   body += "\"daily_pnl\":" + Money(g_dailyProfit) + ",";
   body += "\"open_positions\":" + IntegerToString(openPositions) + ",";
   body += "\"bid\":" + Cloud_LevelValue(bid) + ",";
   body += "\"ask\":" + Cloud_LevelValue(ask) + ",";
   body += "\"ema50\":" + Cloud_LevelValue(ema) + ",";
   body += "\"ema_bias\":" + (bias == "" ? "null" : "\"" + bias + "\"") + ",";
   body += "\"armed_buy_stop\":" + Cloud_LevelValue(armedBuy) + ",";
   body += "\"armed_sell_stop\":" + Cloud_LevelValue(armedSell) + ",";
   body += "\"active_entry\":" + Cloud_LevelValue(activeEntry) + ",";
   body += "\"active_sl\":" + Cloud_LevelValue(activeSl) + ",";
   body += "\"active_side\":" + (activeSide == "" ? "null" : "\"" + activeSide + "\"") + ",";
   body += "\"timestamp\":" + Cloud_NowMs() + ",";
   body += "\"event\":\"" + eventType + "\"";
   if(message != "")
      body += ",\"message\":\"" + Cloud_JsonEscape(message) + "\"";
   body += ",\"stats\":{";
   body += "\"total_trades\":" + IntegerToString(total) + ",";
   body += "\"winning_trades\":" + IntegerToString(wins) + ",";
   body += "\"win_rate\":" + DoubleToString(winRate, 2) + ",";
   body += "\"profit_factor\":" + DoubleToString(profitFactor, 2) + ",";
   body += "\"net_profit\":" + Money(netProfit) + ",";
   body += "\"max_drawdown\":" + Money(maxDrawdown);
   body += "}}";
   return body;
}

void Cloud_SendHeartbeat(const string eventType = "HEARTBEAT", const string message = "")
{
   if(!Cloud_Tradable()) return;
   Cloud_Send(Cloud_HeartbeatUrl(), Cloud_BuildHeartbeat(eventType, message));
}

//----- Trader journal (plain-English decision stream) -----
// Skip entries are throttled: a reason is posted when it changes and then at
// most once per InpJournalSkipRepeatSeconds, so a quiet weekend cannot flood
// the web feed. Key events (armed / entry / trail / win / loss) post at once.

void Journal_Snapshot(double &ema, double &atr, double &volRatio)
{
   ema = 0.0;
   atr = 0.0;
   volRatio = 0.0;

   double value = 0.0;
   if(EmaValue(value) && value > 0.0) ema = value;

   double atrValues[];
   if(atrHandle != INVALID_HANDLE && CopyBuffer(atrHandle, 0, 0, 1, atrValues) > 0)
      atr = atrValues[0];

   long vol[];
   int need = InpVolAvgBars + 2;
   if(CopyTickVolume(g_symbol, PERIOD_M1, 0, need, vol) >= need)
   {
      int current = ArraySize(vol) - 1;
      long sum = 0;
      for(int i = current - 1; i >= current - InpVolAvgBars && i >= 0; i--)
         sum += vol[i];
      double average = (double)sum / (double)InpVolAvgBars;
      if(average > 0.0)
         volRatio = (double)vol[current] / average;
   }
}

string Journal_Field(const double value, const int digits)
{
   if(value <= 0.0) return "null";
   return DoubleToString(value, digits);
}

string Journal_BuildEntry(const string category, const string headline, const string detail,
                          const double eventPrice, const double ema, const double atr,
                          const double volRatio, const double pnl)
{
   int digits = (int)SymbolInfoInteger(g_symbol, SYMBOL_DIGITS);
   if(digits <= 0) digits = _Digits;

   string body = "{";
   body += "\"timestamp\":" + Cloud_NowMs() + ",";
   body += "\"category\":\"" + category + "\",";
   body += "\"headline\":\"" + Cloud_JsonEscape(headline) + "\",";
   body += "\"detail\":\"" + Cloud_JsonEscape(detail) + "\",";
   body += "\"price\":" + Journal_Field(eventPrice, digits) + ",";
   body += "\"ema50\":" + Journal_Field(ema, digits) + ",";
   body += "\"atr\":" + Journal_Field(atr, digits) + ",";
   body += "\"volume_ratio\":" + (volRatio > 0.0 ? DoubleToString(volRatio, 2) : "null") + ",";
   body += "\"spread\":" + IntegerToString((int)SymbolInfoInteger(g_symbol, SYMBOL_SPREAD)) + ",";
   body += "\"pnl\":" + DoubleToString(pnl, 2);
   body += "}";
   return body;
}

void Journal_Flush()
{
   if(g_journalCount == 0) return;
   if(!InpJournalCloudEnabled || !Cloud_Tradable()) return;

   string entries = "";
   for(int i = 0; i < g_journalCount; i++)
   {
      if(i > 0) entries += ",";
      entries += g_journalEntries[i];
   }

   string payload = "{\"bot_id\":\"goldm1_master\",\"entries\":[" + entries + "]}";
   // Cloud_Send queues the batch on a transport failure, so clearing here is
   // safe: a delivered batch is mirrored and a failed one is retried later.
   Cloud_Send(Cloud_JournalUrl(), payload);
   ArrayResize(g_journalEntries, 0);
   g_journalCount = 0;
}

void Journal_Push(const string entry)
{
   if(!InpJournalCloudEnabled || !Cloud_Tradable()) return;
   ArrayResize(g_journalEntries, g_journalCount + 1);
   g_journalEntries[g_journalCount] = entry;
   g_journalCount++;
   if(g_journalCount >= MathMax(1, InpJournalBatchSize)) Journal_Flush();
}

void Journal_Event(const string category, const string headline, const string detail,
                   const double eventPrice, const double ema, const double atr,
                   const double volRatio, const double pnl)
{
   Journal_Push(Journal_BuildEntry(category, headline, detail, eventPrice, ema, atr, volRatio, pnl));
}

void Journal_Now(const string category, const string headline, const string detail,
                 const double eventPrice, const double ema, const double atr,
                 const double volRatio, const double pnl)
{
   Journal_Event(category, headline, detail, eventPrice, ema, atr, volRatio, pnl);
   Journal_Flush();
}

bool Journal_ThrottleOK(string &lastReason, datetime &lastTime, const string reason)
{
   datetime now = TimeCurrent();
   int repeat = MathMax(30, InpJournalSkipRepeatSeconds);
   if(reason != lastReason || lastTime == 0 || (int)(now - lastTime) >= repeat)
   {
      lastReason = reason;
      lastTime = now;
      return true;
   }
   return false;
}

void Journal_Skip(const string reasonKey, const string headline, const string detail)
{
   if(!InpJournalCloudEnabled) return;
   if(!Journal_ThrottleOK(g_lastSkipReason, g_lastSkipPostTime, reasonKey)) return;
   double ema = 0.0, atr = 0.0, volRatio = 0.0;
   Journal_Snapshot(ema, atr, volRatio);
   Journal_Now("SKIP", headline, detail, SymbolInfoDouble(g_symbol, SYMBOL_BID), ema, atr, volRatio, 0.0);
}

void Journal_Lock(const string reasonKey, const string headline, const string detail)
{
   if(!InpJournalCloudEnabled) return;
   if(!Journal_ThrottleOK(g_lastLockReason, g_lastLockPostTime, reasonKey)) return;
   double ema = 0.0, atr = 0.0, volRatio = 0.0;
   Journal_Snapshot(ema, atr, volRatio);
   Journal_Now("LOCK", headline, detail, SymbolInfoDouble(g_symbol, SYMBOL_BID), ema, atr, volRatio, 0.0);
}

//----- Historical trade sync (MT5 History tab -> web app) -----
string Cloud_IsoTime(const datetime value)
{
   if(value <= 0) return "";
   string stamp = TimeToString(value, TIME_DATE|TIME_MINUTES|TIME_SECONDS);
   StringReplace(stamp, ".", "-");
   StringReplace(stamp, " ", "T");
   return stamp + "Z";
}

string Cloud_JsonPrice(const double value)
{
   if(value <= 0.0) return "null";
   int digits = (int)SymbolInfoInteger(g_symbol, SYMBOL_DIGITS);
   if(digits <= 0) digits = _Digits;
   return DoubleToString(value, digits);
}

void Cloud_AppendSyncTrade(string &trades, int &count, const ulong positionId)
{
   if(!HistorySelectByPosition(positionId)) return;

   int deals = HistoryDealsTotal();
   if(deals <= 0) return;

   double inVolume = 0.0, inNotional = 0.0;
   double outVolume = 0.0, outNotional = 0.0;
   double net = 0.0;
   datetime opened = 0, closed = 0;
   string side = "";
   string entryComment = "";

   for(int i = 0; i < deals; i++)
   {
      ulong ticket = HistoryDealGetTicket(i);
      if(ticket == 0) continue;
      if((long)HistoryDealGetInteger(ticket, DEAL_MAGIC) != InpMagic) continue;
      if(HistoryDealGetString(ticket, DEAL_SYMBOL) != g_symbol) continue;

      int dealType = (int)HistoryDealGetInteger(ticket, DEAL_TYPE);
      int entry = (int)HistoryDealGetInteger(ticket, DEAL_ENTRY);
      double volume = HistoryDealGetDouble(ticket, DEAL_VOLUME);
      double price = HistoryDealGetDouble(ticket, DEAL_PRICE);
      datetime when = (datetime)HistoryDealGetInteger(ticket, DEAL_TIME);

      net += HistoryDealGetDouble(ticket, DEAL_PROFIT)
           + HistoryDealGetDouble(ticket, DEAL_SWAP)
           + HistoryDealGetDouble(ticket, DEAL_COMMISSION);

      if(entry == DEAL_ENTRY_IN)
      {
         if(side == "")
         {
            side = (dealType == DEAL_TYPE_BUY) ? "BUY" : "SELL";
            entryComment = HistoryDealGetString(ticket, DEAL_COMMENT);
         }
         inVolume += volume;
         inNotional += price * volume;
         if(opened == 0 || when < opened) opened = when;
      }
      else if(entry == DEAL_ENTRY_OUT || entry == DEAL_ENTRY_INOUT)
      {
         outVolume += volume;
         outNotional += price * volume;
         if(when > closed) closed = when;
      }
   }

   if(side == "" || inVolume <= 0.0 || closed == 0) return;

   double entryPrice = inNotional / inVolume;
   double exitPrice = (outVolume > 0.0) ? outNotional / outVolume : 0.0;

   if(count > 0) trades += ",";
   trades += "{";
   trades += "\"id\":\"mt5:" + IntegerToString((long)positionId) + "\",";
   trades += "\"position_id\":\"" + IntegerToString((long)positionId) + "\",";
   trades += "\"ticket\":\"" + IntegerToString((long)positionId) + "\",";
   trades += "\"symbol\":\"" + Cloud_JsonEscape(g_symbol) + "\",";
   trades += "\"side\":\"" + side + "\",";
   trades += "\"lots\":" + DoubleToString(inVolume, 2) + ",";
   trades += "\"entry_price\":" + Cloud_JsonPrice(entryPrice) + ",";
   trades += "\"exit_price\":" + Cloud_JsonPrice(exitPrice) + ",";
   trades += "\"net_profit\":" + DoubleToString(net, 2) + ",";
   trades += "\"currency\":\"" + AccountInfoString(ACCOUNT_CURRENCY) + "\",";
   trades += "\"opened_at\":\"" + Cloud_IsoTime(opened) + "\",";
   trades += "\"closed_at\":\"" + Cloud_IsoTime(closed) + "\",";
   trades += "\"source\":\"mt5\",";
   trades += "\"strategy\":\"GoldM1Scalper Cloud Master\",";
   trades += "\"entry_comment\":\"" + Cloud_JsonEscape(entryComment) + "\"";
   trades += "}";
   count++;
}

/**
 * Posts every closed position from MT5's History tab to the web app so the
 * dashboard matches the terminal exactly. Runs on start-up and is safe to
 * repeat: the server dedupes on position id.
 */
void Cloud_SyncHistory()
{
   if(!Cloud_Tradable()) return;

   datetime from = TimeCurrent() - (datetime)InpHistorySyncDays * 86400;
   if(!HistorySelect(from, TimeCurrent() + 60))
   {
      Cloud_Log("history sync: HistorySelect failed");
      return;
   }

   ulong ids[];
   int idCount = 0;
   int total = HistoryDealsTotal();

   for(int i = 0; i < total; i++)
   {
      ulong ticket = HistoryDealGetTicket(i);
      if(ticket == 0) continue;
      if((long)HistoryDealGetInteger(ticket, DEAL_MAGIC) != InpMagic) continue;
      if(HistoryDealGetString(ticket, DEAL_SYMBOL) != g_symbol) continue;
      int entry = (int)HistoryDealGetInteger(ticket, DEAL_ENTRY);
      if(entry != DEAL_ENTRY_OUT && entry != DEAL_ENTRY_INOUT) continue;

      ulong posId = (ulong)HistoryDealGetInteger(ticket, DEAL_POSITION_ID);
      bool seen = false;
      for(int j = 0; j < idCount; j++)
         if(ids[j] == posId) { seen = true; break; }
      if(seen) continue;

      ArrayResize(ids, idCount + 1);
      ids[idCount] = posId;
      idCount++;
   }

   if(idCount == 0)
   {
      Cloud_Log("history sync: no closed deals in the last " + IntegerToString(InpHistorySyncDays) + " days");
      return;
   }

   // Keep the most recent trades when the window holds more than the cap.
   int first = MathMax(0, idCount - MathMax(1, InpHistorySyncMax));
   int chunk = 20;
   int submitted = 0;

   for(int start = first; start < idCount; start += chunk)
   {
      string trades = "";
      int count = 0;
      for(int i = start; i < idCount && count < chunk; i++)
         Cloud_AppendSyncTrade(trades, count, ids[i]);

      if(count == 0) continue;

      string body = "{";
      body += "\"bot_id\":\"goldm1_master\",";
      body += "\"account_number\":\"" + IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN)) + "\",";
      body += "\"trades\":[" + trades + "]}";

      if(Cloud_Send(Cloud_SyncHistoryUrl(), body))
         submitted += count;
      else
         Cloud_Log("history sync: chunk starting at " + IntegerToString(start) + " not accepted");
   }

   Cloud_Log("history sync: submitted " + IntegerToString(submitted) + " of " +
             IntegerToString(idCount - first) + " closed trades");
}

//============================= STRATEGY ==============================
void ManagePosition()
{
   ulong posTicket = 0;
   int posType = -1;
   double entry = 0, sl = 0;

   int total = PositionsTotal();
   for(int i = 0; i < total; i++)
   {
      ulong ticket = PositionGetTicket(i);
      if(!PositionSelectByTicket(ticket)) continue;
      if(PositionGetString(POSITION_SYMBOL) != g_symbol) continue;
      if((long)PositionGetInteger(POSITION_MAGIC) != InpMagic) continue;
      posTicket = ticket;
      posType = (int)PositionGetInteger(POSITION_TYPE);
      entry = PositionGetDouble(POSITION_PRICE_OPEN);
      sl = PositionGetDouble(POSITION_SL);
      break;
   }
   if(posTicket == 0)
   {
      g_hadPosition = false;
      return;
   }

   double point = SymbolInfoDouble(g_symbol, SYMBOL_POINT);
   double bid = SymbolInfoDouble(g_symbol, SYMBOL_BID);
   double ask = SymbolInfoDouble(g_symbol, SYMBOL_ASK);

   double profitPts = 0;
   if(posType == POSITION_TYPE_BUY) profitPts = (bid - entry) / point;
   else profitPts = (entry - ask) / point;

   // Breakeven
   if(profitPts >= InpBreakevenTriggerPts)
   {
      double newSL = 0;
      if(posType == POSITION_TYPE_BUY) newSL = entry + InpBreakevenLockPts * point;
      else newSL = entry - InpBreakevenLockPts * point;

      bool better = false;
      if(posType == POSITION_TYPE_BUY && newSL > sl) better = true;
      if(posType == POSITION_TYPE_SELL && newSL < sl) better = true;

      if(better)
      {
         trade.PositionModify(posTicket, newSL, PositionGetDouble(POSITION_TP));
         Journal((posType == POSITION_TYPE_BUY ? "BUY" : "SELL") + " breakeven lock: SL moved to " +
                 DoubleToString(newSL, _Digits) + " (profit locked +" +
                 IntegerToString(InpBreakevenLockPts) + " pts).");
      }
   }

   if(PositionSelectByTicket(posTicket))
      sl = PositionGetDouble(POSITION_SL);

   // Trailing
   double trailSL = 0;
   if(posType == POSITION_TYPE_BUY) trailSL = bid - InpTrailDistancePts * point;
   else trailSL = ask + InpTrailDistancePts * point;

   bool pastBE = (profitPts >= InpBreakevenTriggerPts);
   if(pastBE)
   {
      bool better = false;
      if(posType == POSITION_TYPE_BUY && trailSL > sl) better = true;
      if(posType == POSITION_TYPE_SELL && trailSL < sl) better = true;

      if(better)
      {
         if(posType == POSITION_TYPE_BUY && trailSL < bid)
            trade.PositionModify(posTicket, trailSL, PositionGetDouble(POSITION_TP));
         if(posType == POSITION_TYPE_SELL && trailSL > ask)
            trade.PositionModify(posTicket, trailSL, PositionGetDouble(POSITION_TP));
      }
   }

   g_hadPosition = true;
}

void TryEntry()
{
   if(DailyLocked())
   {
      Journal("Skipped: daily lock active (trades=" + IntegerToString(g_tradesToday) + "/" +
              IntegerToString(InpMaxTradesPerDay) + ", P&L=" + DoubleToString(g_dailyProfit, 2) + ").");

      string lockKey = "daily-limit";
      string lockHeadline = "Stood down: daily trade limit reached (" +
                            IntegerToString(g_tradesToday) + "/" +
                            IntegerToString(InpMaxTradesPerDay) + ")";
      string lockDetail = "No new orders today. The bot protects the account after its planned " +
                          "number of trades; it resumes on the next trading day.";
      if(g_tradesToday < InpMaxTradesPerDay)
      {
         if(g_dailyProfit >= InpDailyProfitTargetUSD)
         {
            lockKey = "daily-profit";
            lockHeadline = "Stood down: daily profit target hit (" + Money(g_dailyProfit) + ")";
            lockDetail = "The day is green, so the bot locks in the result and stops trading " +
                         "instead of giving it back.";
         }
         else
         {
            lockKey = "daily-loss";
            lockHeadline = "Stood down: daily max loss hit (" + Money(g_dailyProfit) + ")";
            lockDetail = "The daily risk budget is used up. The bot stays flat to protect the " +
                         "account until tomorrow.";
         }
      }
      Journal_Lock(lockKey, lockHeadline, lockDetail);
      return;
   }
   if(!InSession())
   {
      MqlDateTime nowDt;
      TimeToStruct(TimeCurrent(), nowDt);
      Journal_Skip("outside-session",
                   "Skipped: outside the London / New York session",
                   "Broker time is " + Two(nowDt.hour) + ":" + Two(nowDt.min) + ", outside " +
                   Two(InpSessionStartHour) + ":00-" + Two(InpSessionEndHour) +
                   ":00. Thin liquidity is not traded.");
      return;
   }
   if(!SpreadOK())
   {
      int currentSpread = (int)SymbolInfoInteger(g_symbol, SYMBOL_SPREAD);
      Journal("Skipped: spread " + IntegerToString(currentSpread) +
              " pts > max " + IntegerToString(InpMaxSpreadPoints) + ".");
      Journal_Skip("wide-spread",
                   "Skipped: spread too wide (" + IntegerToString(currentSpread) + " pts)",
                   "Broker spread is above the " + IntegerToString(InpMaxSpreadPoints) +
                   "-pt cap, so the entry cost would eat the edge.");
      return;
   }

   int dir = 0;
   string skipKey = "";
   string skipText = "";
   if(!MomentumFilterOK(dir, skipKey, skipText))
   {
      Journal_Skip(skipKey, skipText,
                   "No order placed. The entry filter rejected this candle, so the bot stays flat.");
      return;
   }

   double point = SymbolInfoDouble(g_symbol, SYMBOL_POINT);
   double ask = SymbolInfoDouble(g_symbol, SYMBOL_ASK);
   double bid = SymbolInfoDouble(g_symbol, SYMBOL_BID);

   // 50-EMA direction gate: buy stops only above the EMA, sell stops below it.
   bool allowBuy = true;
   bool allowSell = true;
   double ema = 0.0;
   if(InpUseEmaTrend)
   {
      if(!EmaValue(ema) || ema <= 0.0)
      {
         // No trend reference yet: never arm blind.
         Journal_Skip("no-ema",
                      "Skipped: 50-EMA has no value yet",
                      "Without a trend reference the bot will not arm stop orders blind.");
         return;
      }
      allowBuy = (bid > ema);
      allowSell = (bid < ema);
      if(!allowBuy && !allowSell)
      {
         // Price is sitting exactly on the EMA: no edge.
         Journal_Skip("on-ema",
                      "Skipped: price is sitting on the 50-EMA",
                      "Price " + Px(bid) + " is level with the 50-EMA " + Px(ema) +
                      " — no trend edge in either direction.");
         return;
      }
   }

   if(InpUsePendingStopOrders)
   {
      int total = OrdersTotal();
      for(int i = 0; i < total; i++)
      {
         ulong t = OrderGetTicket(i);
         if(OrderGetString(ORDER_SYMBOL) != g_symbol) continue;
         if((long)OrderGetInteger(ORDER_MAGIC) != InpMagic) continue;

         // A pending order is already armed.
         Journal_Skip("already-armed",
                      "Waiting: a stop order is already armed",
                      "Order #" + IntegerToString((long)t) +
                      " is live, so the bot waits for it to trigger or expire instead of stacking another setup.");
         return;
      }

      double mh = MicroHigh();
      double ml = MicroLow();
      double buyPrice = mh + InpBufferPoints * point;
      double sellPrice = ml - InpBufferPoints * point;

      int stopsLevel = (int)SymbolInfoInteger(g_symbol, SYMBOL_TRADE_STOPS_LEVEL);
      double minDist = stopsLevel * point;
      if(buyPrice - ask < minDist) buyPrice = ask + minDist + InpBufferPoints * point;
      if(bid - sellPrice < minDist) sellPrice = bid - minDist - InpBufferPoints * point;

      double slDist = MathMax(InpInitialSLPoints * point, minDist + point);
      double buySL = buyPrice - slDist;
      double sellSL = sellPrice + slDist;
      double lots = CalcLots(slDist / point);
      if(lots <= 0)
      {
         Journal("Skipped: lot calc returned 0 (risk too large for stop).");
         return;
      }

      datetime expiry = TimeCurrent() + InpPendingExpireBars * 60;
      string armed = "";

      if(allowBuy)
      {
         if(trade.BuyStop(lots, buyPrice, g_symbol, buySL, 0.0, ORDER_TIME_SPECIFIED, expiry, "GoldM1 buy stop"))
         {
            Journal("Placed BUY STOP " + DoubleToString(lots, 2) + " @ " + DoubleToString(buyPrice, _Digits) +
                    " SL " + DoubleToString(buySL, _Digits) + " (expires " +
                    TimeToString(expiry, TIME_MINUTES) + ").");
            armed += "BUY STOP @ " + Px(buyPrice) + " (SL " + Px(buySL) + ")";
         }
         else
            Journal("Failed BUY STOP: " + trade.ResultRetcodeDescription());
      }

      if(allowSell)
      {
         if(trade.SellStop(lots, sellPrice, g_symbol, sellSL, 0.0, ORDER_TIME_SPECIFIED, expiry, "GoldM1 sell stop"))
         {
            Journal("Placed SELL STOP " + DoubleToString(lots, 2) + " @ " + DoubleToString(sellPrice, _Digits) +
                    " SL " + DoubleToString(sellSL, _Digits) + " (expires " +
                    TimeToString(expiry, TIME_MINUTES) + ").");
            if(armed != "") armed += " / ";
            armed += "SELL STOP @ " + Px(sellPrice) + " (SL " + Px(sellSL) + ")";
         }
         else
            Journal("Failed SELL STOP: " + trade.ResultRetcodeDescription());
      }

      if(armed != "")
      {
         Cloud_SendHeartbeat("ORDER_ARMED", "Order armed: " + armed);

         double emaNow = 0.0, atrNow = 0.0, volNow = 0.0;
         Journal_Snapshot(emaNow, atrNow, volNow);
         string bias = (emaNow > 0.0 && bid > emaNow) ? "above" : "below";
         string armedDetail = "Momentum candle closed " + (dir > 0 ? "up" : "down") +
                              " with " + DoubleToString(volNow, 2) + "x volume and price is " +
                              bias + " the 50-EMA. OCO stops bracket the " +
                              DoubleToString(InpMicroLookback, 0) + "-bar range (high " + Px(mh) +
                              " / low " + Px(ml) + ") and expire in " +
                              IntegerToString(InpPendingExpireBars) + " M1 bars.";
         Journal_Now("ARMED", "Armed " + armed, armedDetail, bid, emaNow, atrNow, volNow, 0.0);
      }
      return;
   }

   // Market entry on displacement.
   if(dir == 1 && !allowBuy)
   {
      Journal_Skip("against-ema",
                   "Skipped: BUY momentum against the 50-EMA trend",
                   "The candle pushed up but price is below the 50-EMA, so the trend filter blocked the trade.");
      return;
   }
   if(dir == -1 && !allowSell)
   {
      Journal_Skip("against-ema",
                   "Skipped: SELL momentum against the 50-EMA trend",
                   "The candle pushed down but price is above the 50-EMA, so the trend filter blocked the trade.");
      return;
   }

   double lots = CalcLots(InpInitialSLPoints);
   if(lots <= 0)
   {
      Journal("Skipped: lot calc 0.");
      return;
   }

   if(dir == 1)
   {
      double sl = ask - InpInitialSLPoints * point;
      if(trade.Buy(lots, g_symbol, ask, sl, 0.0, "GoldM1 buy"))
         Journal("Market BUY " + DoubleToString(lots, 2) + " @ " + DoubleToString(ask, _Digits) +
                 " SL " + DoubleToString(sl, _Digits) + " (momentum up).");
      else
         Journal("Failed BUY: " + trade.ResultRetcodeDescription());
   }
   else
   {
      double sl = bid + InpInitialSLPoints * point;
      if(trade.Sell(lots, g_symbol, bid, sl, 0.0, "GoldM1 sell"))
         Journal("Market SELL " + DoubleToString(lots, 2) + " @ " + DoubleToString(bid, _Digits) +
                 " SL " + DoubleToString(sl, _Digits) + " (momentum down).");
      else
         Journal("Failed SELL: " + trade.ResultRetcodeDescription());
   }
}

//============================= EVENTS ==============================
void OnTradeTransaction(const MqlTradeTransaction &trans,
                        const MqlTradeRequest &request,
                        const MqlTradeResult &result)
{
   if(!Cloud_Tradable()) return;

   if(trans.type == TRADE_TRANSACTION_DEAL_ADD)
   {
      if(!HistoryDealSelect(trans.deal)) return;
      if((long)HistoryDealGetInteger(trans.deal, DEAL_MAGIC) != InpMagic) return;
      if(HistoryDealGetString(trans.deal, DEAL_SYMBOL) != g_symbol) return;

      ulong positionId = (ulong)HistoryDealGetInteger(trans.deal, DEAL_POSITION_ID);
      double price = HistoryDealGetDouble(trans.deal, DEAL_PRICE);
      double volume = HistoryDealGetDouble(trans.deal, DEAL_VOLUME);
      int entry = (int)HistoryDealGetInteger(trans.deal, DEAL_ENTRY);
      string side = (ENUM_DEAL_TYPE)HistoryDealGetInteger(trans.deal, DEAL_TYPE) == DEAL_TYPE_BUY ? "BUY" : "SELL";

      if(entry == DEAL_ENTRY_IN)
      {
         double sl = 0.0, tp = 0.0;
         if(PositionSelectByTicket(positionId))
         {
            sl = PositionGetDouble(POSITION_SL);
            tp = PositionGetDouble(POSITION_TP);
         }
         Cloud_Send(Cloud_SignalUrl(), Cloud_BuildSignal("ENTRY", positionId, side, price, sl, tp, volume));
         g_lastSlTicket = positionId;
         g_lastSlSent = sl;
         Cloud_SendHeartbeat("INFO", "Entry filled: " + side + " " + DoubleToString(volume, 2) +
                                      " @ " + Px(price));

         string entryComment = HistoryDealGetString(trans.deal, DEAL_COMMENT);
         bool stopFill = (StringFind(entryComment, "stop") >= 0);
         double emaNow = 0.0, atrNow = 0.0, volNow = 0.0;
         Journal_Snapshot(emaNow, atrNow, volNow);
         string biasText = "flat";
         if(emaNow > 0.0) biasText = (price > emaNow) ? "above the 50-EMA (bullish)" : "below the 50-EMA (bearish)";
         string entryDetail = (stopFill
                              ? "The armed stop order triggered as price broke the micro-structure level."
                              : "Momentum displacement triggered a market entry.") +
                              string(" Filled ") + DoubleToString(volume, 2) + " lots at " + Px(price) +
                              ", stop " + (sl > 0.0 ? Px(sl) : "managed") +
                              ", price is " + biasText + ", tick volume " +
                              (volNow > 0.0 ? DoubleToString(volNow, 2) + "x average." : "normal.");
         Journal_Now("ENTRY",
                     (stopFill ? "Stop order filled: " : "Market entry: ") + side + " " +
                     DoubleToString(volume, 2) + " lots @ " + Px(price),
                     entryDetail, price, emaNow, atrNow, volNow, 0.0);
      }
      else if(entry == DEAL_ENTRY_OUT || entry == DEAL_ENTRY_INOUT)
      {
         Cloud_Send(Cloud_SignalUrl(), Cloud_BuildSignal("CLOSE", positionId, side, price, 0.0, 0.0, volume));
         g_lastSlTicket = 0;
         g_lastSlSent = 0.0;

         double profit = HistoryDealGetDouble(trans.deal, DEAL_PROFIT)
                       + HistoryDealGetDouble(trans.deal, DEAL_SWAP)
                       + HistoryDealGetDouble(trans.deal, DEAL_COMMISSION);
         RecomputeDaily();
         Cloud_SendHeartbeat("TRADE_CLOSED", "Trade #" + IntegerToString((long)positionId) + " closed at " +
                                             Px(price) + " (" + Money(profit) + ")");

         int dealReason = (int)HistoryDealGetInteger(trans.deal, DEAL_REASON);
         string exitLabel = "Closed by the EA";
         if(dealReason == DEAL_REASON_SL) exitLabel = "Stop loss hit";
         else if(dealReason == DEAL_REASON_TP) exitLabel = "Take profit hit";
         else if(dealReason == DEAL_REASON_SO) exitLabel = "Stop out";

         bool won = (profit >= 0.0);
         string outcome = won ? "WIN" : "LOSS";
         string sizeText = DoubleToString(volume, 2) + " lots";
         string exitDetail;
         if(won && dealReason == DEAL_REASON_SL)
            exitDetail = "The trailing stop locked the gain as price kept moving in our favour. " +
                         sizeText + " closed at " + Px(price) + " for " + Money(profit) +
                         " net after swap and commission.";
         else if(won && dealReason == DEAL_REASON_TP)
            exitDetail = "Price reached the profit target. " + sizeText + " closed at " + Px(price) +
                         " for " + Money(profit) + " net after swap and commission.";
         else if(!won && dealReason == DEAL_REASON_SL)
            exitDetail = "A reversal ran through the stop at " + Px(price) + ". " + sizeText +
                         " closed for " + Money(profit) + " net after swap and commission, before " +
                         "the trade could extend.";
         else
            exitDetail = "The position closed at " + Px(price) + " for " + Money(profit) +
                         " net after swap and commission.";

         double emaNow = 0.0, atrNow = 0.0, volNow = 0.0;
         Journal_Snapshot(emaNow, atrNow, volNow);
         Journal_Now(outcome,
                     exitLabel + " (" + (profit >= 0.0 ? "+" : "") + Money(profit) + ")",
                     exitDetail, price, emaNow, atrNow, volNow, profit);

         if(DailyLocked())
         {
            string afterKey = "daily-trades";
            string afterHeadline = "Day locked after " + IntegerToString(g_tradesToday) + "/" +
                                   IntegerToString(InpMaxTradesPerDay) + " trades";
            string afterDetail = "Daily P&L is " + Money(g_dailyProfit) +
                                 ". The bot will not open another position until the next trading day.";
            if(g_tradesToday < InpMaxTradesPerDay)
            {
               if(g_dailyProfit >= InpDailyProfitTargetUSD)
               {
                  afterKey = "daily-profit";
                  afterHeadline = "Day locked: profit target reached (" + Money(g_dailyProfit) + ")";
               }
               else
               {
                  afterKey = "daily-loss";
                  afterHeadline = "Day locked: max daily loss reached (" + Money(g_dailyProfit) + ")";
               }
            }
            Journal_Lock(afterKey, afterHeadline, afterDetail);
         }
      }
      return;
   }

   if(trans.type == TRADE_TRANSACTION_POSITION)
   {
      if(!PositionSelectByTicket(trans.position)) return;
      if((long)PositionGetInteger(POSITION_MAGIC) != InpMagic) return;

      double newSl = PositionGetDouble(POSITION_SL);
      if(newSl <= 0.0) return;

      double entryPrice = PositionGetDouble(POSITION_PRICE_OPEN);
      double point = SymbolInfoDouble(g_symbol, SYMBOL_POINT);
      if(point <= 0) point = _Point;

      if(g_lastSlTicket == trans.position && g_lastSlSent > 0.0)
      {
         if(MathAbs(newSl - g_lastSlSent) < InpMinTrailStep * point)
            return; // Same stop, or a move too small to be worth a signal.
      }

      string side = (ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY ? "BUY" : "SELL";
      double price = PositionGetDouble(POSITION_PRICE_CURRENT);
      double lots = PositionGetDouble(POSITION_VOLUME);
      double tp = PositionGetDouble(POSITION_TP);
      double lockTolerance = (InpBreakevenLockPts + 3) * point;

      if(MathAbs(newSl - entryPrice) <= lockTolerance)
      {
         Cloud_Send(Cloud_SignalUrl(), Cloud_BuildSignal("BREAKEVEN", trans.position, side, price, newSl, tp, lots));
         Cloud_SendHeartbeat("BREAKEVEN", "Breakeven locked at " + Px(newSl) + " · #" + IntegerToString((long)trans.position));

         double emaNow = 0.0, atrNow = 0.0, volNow = 0.0;
         Journal_Snapshot(emaNow, atrNow, volNow);
         Journal_Now("TRAIL", "Breakeven locked at " + Px(newSl),
                     "The trade moved " + IntegerToString(InpBreakevenTriggerPts) +
                     " pts in our favour, so the stop moved to entry " + Px(entryPrice) +
                     " plus " + IntegerToString(InpBreakevenLockPts) +
                     " pts. From here a reversal cannot turn this into a loss.",
                     price, emaNow, atrNow, volNow, 0.0);
      }
      else
      {
         Cloud_Send(Cloud_SignalUrl(), Cloud_BuildSignal("TRAIL_SL", trans.position, side, price, newSl, tp, lots));
         Cloud_SendHeartbeat("TRAIL_SL", "Trailing stop moved to " + Px(newSl) + " · #" + IntegerToString((long)trans.position));

         double lockedPts = (side == "BUY") ? (newSl - entryPrice) / point : (entryPrice - newSl) / point;
         double emaNow = 0.0, atrNow = 0.0, volNow = 0.0;
         Journal_Snapshot(emaNow, atrNow, volNow);
         Journal_Now("TRAIL", "Trailing stop moved to " + Px(newSl),
                     "Price extended in our favour, so the stop trailed to " + Px(newSl) +
                     ", locking roughly " + DoubleToString(lockedPts, 0) +
                     " pts of profit if the move reverses.",
                     price, emaNow, atrNow, volNow, 0.0);
      }

      g_lastSlTicket = trans.position;
      g_lastSlSent = newSl;
   }
}

//============================= LIFECYCLE ==============================
int OnInit()
{
   g_symbol = _Symbol;
   trade.SetExpertMagicNumber(InpMagic);
   trade.SetDeviationInPoints(20);
   trade.SetTypeFillingBySymbol(g_symbol);

   atrHandle = iATR(g_symbol, PERIOD_M1, InpATRPeriod);
   if(atrHandle == INVALID_HANDLE)
   {
      Print("GoldM1Scalper_CloudMaster: failed to create ATR handle");
      return INIT_FAILED;
   }

   if(InpUseEmaTrend)
   {
      emaHandle = iMA(g_symbol, PERIOD_M1, InpEmaPeriod, 0, MODE_EMA, PRICE_CLOSE);
      if(emaHandle == INVALID_HANDLE)
      {
         Print("GoldM1Scalper_CloudMaster: failed to create EMA handle");
         return INIT_FAILED;
      }
   }

   // Cloud configuration must be valid before we start trading: a master that
   // trades without broadcasting would silently stop mirroring.
   g_cloudReady = false;
   if(InpCloudEnabled)
   {
      if(StringLen(InpCloudBaseUrl) < 12 || StringFind(InpCloudBaseUrl, "http") != 0)
      {
         Print("[Cloud] InpCloudBaseUrl must be the full app origin, e.g. https://goldpulse.vercel.app");
         return INIT_FAILED;
      }
      if(!InpUseHmac && StringLen(InpMasterSecret) < 16)
      {
         Print("[Cloud] InpMasterSecret is missing or too short (min 16 chars)");
         return INIT_FAILED;
      }
      if(InpUseHmac && StringLen(InpMasterSecret) < 16)
      {
         Print("[Cloud] InpMasterSecret is required for HMAC signing (min 16 chars)");
         return INIT_FAILED;
      }
      g_cloudReady = true;
   }

   MqlDateTime dt;
   TimeToStruct(TimeCurrent(), dt);
   string dateStr = StringFormat("%04d-%02d-%02d", dt.year, dt.mon, dt.day);
   g_journalPath = InpJournalPrefix + dateStr + ".txt";

   RecomputeDaily();

   if(g_cloudReady)
   {
      Cloud_Log("broadcasting to " + Cloud_TrimSlash(InpCloudBaseUrl) +
                " (signals: /api/webhook/master-signal, heartbeat: /api/webhook/bot-heartbeat)");
      // Announce immediately so the monitor is never blank while waiting for
      // the first M1 close, then replay MT5's own History tab so the dashboard
      // shows the full record before the next tick arrives.
      Cloud_SendHeartbeat("HEARTBEAT", "Master EA started on " + g_symbol);
      Cloud_SyncHistory();

      double emaNow = 0.0, atrNow = 0.0, volNow = 0.0;
      Journal_Snapshot(emaNow, atrNow, volNow);
      Journal_Now("SCAN",
                  "Master online — scanning " + g_symbol + " M1",
                  "Session filter " + IntegerToString(InpSessionStartHour) + ":00-" +
                  IntegerToString(InpSessionEndHour) + ":00, risk " +
                  DoubleToString(InpRiskPercent, 2) + "% per trade, max " +
                  IntegerToString(InpMaxTradesPerDay) + " trades today. Waiting for momentum " +
                  "with volume and a clean 50-EMA bias.",
                  SymbolInfoDouble(g_symbol, SYMBOL_BID), emaNow, atrNow, volNow, 0.0);
      // 30-second pulse (plus the per-M1-close heartbeat in OnTick): the web
      // app stays live through weekends and any tick pause.
      EventSetTimer(30);
   }

   Print("GoldM1Scalper_CloudMaster v2.00 initialized on ", g_symbol, " M1. Risk ", InpRiskPercent,
         "%, max ", InpMaxTradesPerDay, " trades/day, session ", InpSessionStartHour, "-",
         InpSessionEndHour, ", EMA ", (InpUseEmaTrend ? IntegerToString(InpEmaPeriod) : "off"), ".");
   Journal("=== GoldM1Scalper_CloudMaster started. Risk=" + DoubleToString(InpRiskPercent, 2) +
           "% MaxTrades/Day=" + IntegerToString(InpMaxTradesPerDay) + " DailyTarget=$" +
           DoubleToString(InpDailyProfitTargetUSD, 2) + " DailyMaxLoss=$" +
           DoubleToString(InpMaxDailyLossUSD, 2) + " Session=" + IntegerToString(InpSessionStartHour) +
           "-" + IntegerToString(InpSessionEndHour) + " EMA=" +
           (InpUseEmaTrend ? IntegerToString(InpEmaPeriod) : "off") + " ===");

   g_lastHeartbeatBar = iTime(g_symbol, PERIOD_M1, 0);
   return INIT_SUCCEEDED;
}

void OnDeinit(const int reason)
{
   Journal_Flush();
   Cloud_FlushQueue();
   EventKillTimer();
   if(atrHandle != INVALID_HANDLE) IndicatorRelease(atrHandle);
   if(emaHandle != INVALID_HANDLE) IndicatorRelease(emaHandle);
   Journal("=== GoldM1Scalper_CloudMaster stopped (reason " + IntegerToString(reason) + "). ===");
}

void OnTimer()
{
   Journal_Flush();
   Cloud_FlushQueue();

   // Independent 30s pulse so the monitor turns green immediately — including
   // weekends, when OnTick never fires and the first bar of the week is hours
   // away. OnTick adds the per-M1-close heartbeat on top of this.
   if(!Cloud_Tradable()) return;

   static datetime lastTimerPulse = 0;
   datetime now = TimeCurrent();
   if(lastTimerPulse == 0 || now - lastTimerPulse >= 30)
   {
      lastTimerPulse = now;
      Cloud_SendHeartbeat("HEARTBEAT", "");
   }
}

void OnTick()
{
   // Heartbeat on every new M1 bar, whether or not we are trading.
   datetime barTime = iTime(g_symbol, PERIOD_M1, 0);
   if(barTime != g_lastHeartbeatBar)
   {
      g_lastHeartbeatBar = barTime;
      Cloud_SendHeartbeat("HEARTBEAT", "");
   }

   // Pending expiry.
   int total = OrdersTotal();
   for(int i = total - 1; i >= 0; i--)
   {
      ulong t = OrderGetTicket(i);
      if(OrderGetString(ORDER_SYMBOL) != g_symbol) continue;
      if((long)OrderGetInteger(ORDER_MAGIC) != InpMagic) continue;
      datetime exp = (datetime)OrderGetInteger(ORDER_TIME_EXPIRATION);
      if(exp > 0 && TimeCurrent() >= exp)
      {
         trade.OrderDelete(t);
         Journal("Pending order " + (string)t + " expired and deleted.");
      }
   }

   bool hasPos = false;
   for(int i = 0; i < PositionsTotal(); i++)
   {
      ulong t = PositionGetTicket(i);
      if(!PositionSelectByTicket(t)) continue;
      if(PositionGetString(POSITION_SYMBOL) != g_symbol) continue;
      if((long)PositionGetInteger(POSITION_MAGIC) != InpMagic) continue;
      hasPos = true;
      break;
   }

   if(hasPos)
   {
      CancelAllPending();
      ManagePosition();
      return;
   }

   if(g_hadPosition)
   {
      g_hadPosition = false;
      RecomputeDaily();
      Journal("Trade closed. Day so far: trades=" + IntegerToString(g_tradesToday) + "/" +
              IntegerToString(InpMaxTradesPerDay) + " P&L=" + DoubleToString(g_dailyProfit, 2) + ".");
   }

   datetime curBarTime = iTime(g_symbol, PERIOD_M1, 0);
   if(curBarTime == g_lastAttemptBar)
      return;
   g_lastAttemptBar = curBarTime;

   TryEntry();
}
//+------------------------------------------------------------------+
