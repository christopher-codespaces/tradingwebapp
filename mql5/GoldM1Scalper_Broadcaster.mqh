//+------------------------------------------------------------------+
//|                                   GoldM1Scalper_Broadcaster.mqh  |
//|            Master -> GoldPulse Cloud signal broadcaster (MT5)    |
//|                                                                  |
//|  Drop this file in <terminal>/MQL5/Include/ and #include it from  |
//|  your GoldM1Scalper EA. Nothing here touches your trading logic:  |
//|  every failure is logged and, at worst, queued for a later retry. |
//+------------------------------------------------------------------+
#ifndef __GOLD_M1_SCALPER_BROADCASTER_MQH__
#define __GOLD_M1_SCALPER_BROADCASTER_MQH__

//--- Inputs (visible in the EA properties dialog) -------------------
input string InpWebhookUrl       = "https://your-app.vercel.app/api/webhook/master-signal"; // GoldPulse webhook URL
input string InpMasterSecret     = "";           // X-MASTER-SECRET (shared secret)
input bool   InpUseHmac          = false;        // Send HMAC signature + timestamp instead of the raw secret
input int    InpTimeoutMs        = 3000;         // WebRequest timeout (milliseconds)
input int    InpRetries          = 2;            // Immediate retries before queueing
input int    InpMagic            = 920250;       // Magic number of the master EA
input bool   InpVerboseLog       = true;         // Print every send/failure to the Experts log
input int    InpMinTrailStep     = 20;           // Minimum SL improvement (points) before sending TRAIL_SL
input int    InpRetryIntervalSec = 5;            // OnTimer flush interval for the retry queue
input int    InpQueueMax         = 50;           // Max queued payloads (oldest dropped beyond this)
input bool   InpAutoDetect       = false;        // Detect events from OnTradeTransaction automatically
input double InpMasterEquityOverride = 0.0;      // 0 = read the live account equity

//--- State ---------------------------------------------------------
string  g_queue[];
int     g_queueCount = 0;
long    g_sequence = 0;
bool    g_initialised = false;
ulong   g_trailTickets[];
double  g_trailValues[];
int     g_trailCount = 0;

//--- Forward declarations (MQL5 resolves these, but being explicit keeps the
//--- file readable and avoids compile-order surprises)
string Broadcaster_SideOf(const ulong ticket);
double Broadcaster_PriceOf(const ulong ticket);
double Broadcaster_TpOf(const ulong ticket);
double Broadcaster_LotsOf(const ulong ticket);
void   Broadcaster_QueuePush(const string body);
void   Broadcaster_FlushQueue();
void   Broadcaster_RememberTrail(const ulong ticket, const double sl);
double Broadcaster_LastTrail(const ulong ticket);
void   Broadcaster_ForgetTrail(const ulong ticket);

//+------------------------------------------------------------------+
//| Helpers                                                          |
//+------------------------------------------------------------------+
string Broadcaster_JsonEscape(const string value)
{
   string out = value;
   StringReplace(out, "\\", "\\\\");
   StringReplace(out, "\"", "\\\"");
   StringReplace(out, "\n", "\\n");
   StringReplace(out, "\r", "\\r");
   StringReplace(out, "\t", "\\t");
   return out;
}

string Broadcaster_Px(const double price)
{
   int digits = (int)SymbolInfoInteger(_Symbol, SYMBOL_DIGITS);
   if(digits <= 0)
      digits = _Digits;
   return DoubleToString(price, digits);
}

string Broadcaster_Lots(const double lots)
{
   return DoubleToString(lots, 2);
}

string Broadcaster_NowMs()
{
   // UTC milliseconds. TimeGMT() is UTC, so the server-side replay window and
   // the 5-second staleness check behave correctly regardless of broker offset.
   return IntegerToString((long)TimeGMT() * 1000);
}

string Broadcaster_NextSignalId(const ulong ticket, const string eventType)
{
   g_sequence++;
   return IntegerToString((long)ticket) + ":" + eventType + ":" + IntegerToString(g_sequence);
}

void Broadcaster_Log(const string message)
{
   if(InpVerboseLog)
      Print("[Broadcaster] ", message);
}

string Broadcaster_BytesToHex(const uchar &data[])
{
   string hex = "";
   int len = ArraySize(data);
   for(int i = 0; i < len; i++)
   {
      string byte = StringFormat("%02x", data[i]);
      hex += byte;
   }
   return hex;
}

//+------------------------------------------------------------------+
//| HMAC-SHA256(secret, timestamp + "." + body) as lowercase hex.     |
//| MQL5's CryptEncode applies HMAC when a key is supplied.           |
//+------------------------------------------------------------------+
string Broadcaster_Hmac(const string timestamp, const string body)
{
   string payload = timestamp + "." + body;
   uchar source[], key[], digest[];
   int sourceLen = StringLen(payload);
   int keyLen = StringLen(InpMasterSecret);

   if(sourceLen <= 0 || keyLen <= 0)
      return "";

   StringToCharArray(payload, source, 0, sourceLen, CP_UTF8);
   StringToCharArray(InpMasterSecret, key, 0, keyLen, CP_UTF8);

   if(CryptEncode(CRYPT_HASH_SHA256, source, key, digest) <= 0)
   {
      Broadcaster_Log("HMAC failed, GetLastError=" + IntegerToString(GetLastError()));
      return "";
   }

   return Broadcaster_BytesToHex(digest);
}

//+------------------------------------------------------------------+
//| Queue management                                                  |
//+------------------------------------------------------------------+
void Broadcaster_QueuePush(const string body)
{
   if(g_queueCount >= InpQueueMax && g_queueCount > 0)
   {
      // Drop the oldest payload: a stale ENTRY is worthless and the server
      // rejects it anyway.
      for(int i = 1; i < g_queueCount; i++)
         g_queue[i - 1] = g_queue[i];
      g_queueCount--;
   }

   ArrayResize(g_queue, g_queueCount + 1);
   g_queue[g_queueCount] = body;
   g_queueCount++;
   Broadcaster_Log("queued payload (" + IntegerToString(g_queueCount) + " pending)");
}

//+------------------------------------------------------------------+
//| Single HTTP POST. Returns the HTTP status, or -1 on transport     |
//| failure. Never throws, never blocks the caller beyond the timeout.|
//+------------------------------------------------------------------+
int Broadcaster_Post(const string body)
{
   string timestamp = Broadcaster_NowMs();
   string headers = "Content-Type: application/json\r\n";

   if(InpUseHmac)
   {
      string signature = Broadcaster_Hmac(timestamp, body);
      if(signature == "")
         return -1;
      headers += "X-MASTER-TIMESTAMP: " + timestamp + "\r\n";
      headers += "X-MASTER-SIGNATURE: " + signature + "\r\n";
   }
   else
   {
      headers += "X-MASTER-SECRET: " + InpMasterSecret + "\r\n";
   }

   char post[], result[];
   string resultHeaders = "";
   int bodyLen = StringLen(body);
   StringToCharArray(body, post, 0, bodyLen, CP_UTF8);

   ResetLastError();
   int status = WebRequest("POST", InpWebhookUrl, headers, InpTimeoutMs, post, result, resultHeaders);

   if(status == -1)
   {
      int errorCode = GetLastError();
      if(errorCode == 4060)
         Broadcaster_Log("WebRequest failed (4060): add " + InpWebhookUrl +
                         " under Tools > Options > Expert Advisors > Allow WebRequest for listed URL");
      else
         Broadcaster_Log("WebRequest transport error, GetLastError=" + IntegerToString(errorCode));
      return -1;
   }

   if(status >= 400)
   {
      string response = CharArrayToString(result, 0, WHOLE_ARRAY, CP_UTF8);
      Broadcaster_Log("HTTP " + IntegerToString(status) + " response: " + response);
   }

   return status;
}

//+------------------------------------------------------------------+
//| Send with immediate retries; queue only transient failures.       |
//+------------------------------------------------------------------+
bool Broadcaster_Send(const string body)
{
   int attempts = MathMax(1, InpRetries + 1);

   for(int attempt = 1; attempt <= attempts; attempt++)
   {
      int status = Broadcaster_Post(body);

      if(status >= 200 && status < 300)
      {
         Broadcaster_Log("sent (" + IntegerToString(status) + ")");
         return true;
      }

      // Definitive rejection: retrying cannot help, and queueing would replay
      // a request the server has already refused.
      bool definitive = (status >= 400 && status < 500 && status != 408 && status != 429);
      if(definitive)
      {
         Broadcaster_Log("rejected by server (" + IntegerToString(status) + "), not retrying");
         return false;
      }

      if(attempt < attempts)
         Sleep(100 * attempt);
   }

   Broadcaster_QueuePush(body);
   return false;
}

//+------------------------------------------------------------------+
//| Payload builders                                                  |
//+------------------------------------------------------------------+
string Broadcaster_BuildPayload(const string eventType,
                                const ulong ticket,
                                const string side,
                                const double price,
                                const double sl,
                                const double tp,
                                const double lots)
{
   double equity = InpMasterEquityOverride;
   if(equity <= 0.0)
      equity = AccountInfoDouble(ACCOUNT_EQUITY);

   string payload = "{";
   payload += "\"signal_id\":\"" + Broadcaster_JsonEscape(Broadcaster_NextSignalId(ticket, eventType)) + "\",";
   payload += "\"event\":\"" + eventType + "\",";
   payload += "\"master_ticket\":" + IntegerToString((long)ticket) + ",";
   payload += "\"symbol\":\"" + Broadcaster_JsonEscape(_Symbol) + "\",";
   payload += "\"side\":\"" + side + "\",";
   payload += "\"price\":" + Broadcaster_Px(price) + ",";
   payload += "\"sl\":" + Broadcaster_Px(sl) + ",";
   payload += "\"tp\":" + Broadcaster_Px(tp) + ",";
   payload += "\"lots\":" + Broadcaster_Lots(lots) + ",";
   payload += "\"master_equity\":" + DoubleToString(equity, 2) + ",";
   payload += "\"ts\":" + Broadcaster_NowMs();
   payload += "}";
   return payload;
}

//+------------------------------------------------------------------+
//| Public API                                                        |
//+------------------------------------------------------------------+
bool Broadcaster_Init()
{
   if(StringLen(InpWebhookUrl) < 12 || StringFind(InpWebhookUrl, "http") != 0)
   {
      Print("[Broadcaster] InpWebhookUrl must be a full https:// URL");
      return false;
   }
   if(StringLen(InpMasterSecret) < 16 && !InpUseHmac)
   {
      Print("[Broadcaster] InpMasterSecret is missing or too short (min 16 chars)");
      return false;
   }

   ArrayResize(g_queue, InpQueueMax);
   g_queueCount = 0;
   g_trailCount = 0;

   EventSetTimer(MathMax(1, InpRetryIntervalSec));
   g_initialised = true;
   Broadcaster_Log("initialised for " + _Symbol + " magic=" + IntegerToString(InpMagic));

   // Announce the session so the operator can see the master came online.
   Broadcaster_Log("equity=" + DoubleToString(AccountInfoDouble(ACCOUNT_EQUITY), 2));
   return true;
}

void Broadcaster_Deinit()
{
   Broadcaster_FlushQueue();
   EventKillTimer();
   g_initialised = false;
}

void Broadcaster_Entry(const ulong ticket, const string side, const double price,
                       const double sl, const double tp, const double lots)
{
   string body = Broadcaster_BuildPayload("ENTRY", ticket, side, price, sl, tp, lots);
   Broadcaster_Send(body);
   Broadcaster_RememberTrail(ticket, sl);
}

void Broadcaster_TrailSL(const ulong ticket, const double newSl)
{
   // Throttle: only send when the stop has improved by at least InpMinTrailStep
   // points, otherwise a tick loop would flood the webhook.
   double last = Broadcaster_LastTrail(ticket);
   if(last > 0.0 && MathAbs(newSl - last) < InpMinTrailStep * _Point)
      return;

   string body = Broadcaster_BuildPayload("TRAIL_SL", ticket, Broadcaster_SideOf(ticket),
                                          Broadcaster_PriceOf(ticket), newSl,
                                          Broadcaster_TpOf(ticket), Broadcaster_LotsOf(ticket));
   Broadcaster_Send(body);
   Broadcaster_RememberTrail(ticket, newSl);
}

void Broadcaster_Breakeven(const ulong ticket, const double sl)
{
   string body = Broadcaster_BuildPayload("BREAKEVEN", ticket, Broadcaster_SideOf(ticket),
                                          Broadcaster_PriceOf(ticket), sl,
                                          Broadcaster_TpOf(ticket), Broadcaster_LotsOf(ticket));
   Broadcaster_Send(body);
   Broadcaster_RememberTrail(ticket, sl);
}

void Broadcaster_Close(const ulong ticket, const double price)
{
   string body = Broadcaster_BuildPayload("CLOSE", ticket, Broadcaster_SideOf(ticket),
                                          price, 0.0, 0.0, Broadcaster_LotsOf(ticket));
   Broadcaster_Send(body);
   Broadcaster_ForgetTrail(ticket);
}

//+------------------------------------------------------------------+
//| Timer: replay queued payloads                                     |
//+------------------------------------------------------------------+
void Broadcaster_OnTimer()
{
   if(!g_initialised || g_queueCount == 0)
      return;

   int pending = g_queueCount;
   for(int i = 0; i < pending; i++)
   {
      if(g_queueCount == 0)
         break;

      string body = g_queue[0];

      // Shift the queue down by one.
      for(int j = 1; j < g_queueCount; j++)
         g_queue[j - 1] = g_queue[j];
      g_queueCount--;

      int status = Broadcaster_Post(body);
      if(status >= 200 && status < 300)
      {
         Broadcaster_Log("queued payload delivered");
         continue;
      }

      Broadcaster_QueuePush(body);
      break; // keep order; try again on the next tick
   }
}

void Broadcaster_FlushQueue()
{
   Broadcaster_OnTimer();
}

//+------------------------------------------------------------------+
//| Position helpers (used to fill side/price/lots automatically)      |
//+------------------------------------------------------------------+
string Broadcaster_SideOf(const ulong ticket)
{
   if(PositionSelectByTicket(ticket))
      return (ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY ? "BUY" : "SELL";
   if(HistoryDealSelect(ticket))
      return (ENUM_DEAL_TYPE)HistoryDealGetInteger(ticket, DEAL_TYPE) == DEAL_TYPE_BUY ? "BUY" : "SELL";
   return "BUY";
}

double Broadcaster_PriceOf(const ulong ticket)
{
   if(PositionSelectByTicket(ticket))
      return PositionGetDouble(POSITION_PRICE_CURRENT);
   return SymbolInfoDouble(_Symbol, SYMBOL_BID);
}

double Broadcaster_TpOf(const ulong ticket)
{
   if(PositionSelectByTicket(ticket))
      return PositionGetDouble(POSITION_TP);
   return 0.0;
}

double Broadcaster_LotsOf(const ulong ticket)
{
   if(PositionSelectByTicket(ticket))
      return PositionGetDouble(POSITION_VOLUME);
   if(HistoryDealSelect(ticket))
      return HistoryDealGetDouble(ticket, DEAL_VOLUME);
   return 0.01;
}

//+------------------------------------------------------------------+
//| Trail throttling state                                            |
//+------------------------------------------------------------------+
int Broadcaster_TrailIndex(const ulong ticket)
{
   for(int i = 0; i < g_trailCount; i++)
      if(g_trailTickets[i] == ticket)
         return i;
   return -1;
}

double Broadcaster_LastTrail(const ulong ticket)
{
   int index = Broadcaster_TrailIndex(ticket);
   return index >= 0 ? g_trailValues[index] : 0.0;
}

void Broadcaster_RememberTrail(const ulong ticket, const double sl)
{
   int index = Broadcaster_TrailIndex(ticket);
   if(index >= 0)
   {
      g_trailValues[index] = sl;
      return;
   }
   ArrayResize(g_trailTickets, g_trailCount + 1);
   ArrayResize(g_trailValues, g_trailCount + 1);
   g_trailTickets[g_trailCount] = ticket;
   g_trailValues[g_trailCount] = sl;
   g_trailCount++;
}

void Broadcaster_ForgetTrail(const ulong ticket)
{
   int index = Broadcaster_TrailIndex(ticket);
   if(index < 0)
      return;
   for(int i = index + 1; i < g_trailCount; i++)
   {
      g_trailTickets[i - 1] = g_trailTickets[i];
      g_trailValues[i - 1] = g_trailValues[i];
   }
   g_trailCount--;
}

//+------------------------------------------------------------------+
//| Optional automatic event detection                                |
//| Call from the EA: OnTradeTransaction(trans, request, result)      |
//| { Broadcaster_OnTradeTransaction(trans); ...your logic... }       |
//+------------------------------------------------------------------+
void Broadcaster_OnTradeTransaction(const MqlTradeTransaction &trans)
{
   if(!InpAutoDetect || !g_initialised)
      return;

   // Entry / close detection
   if(trans.type == TRADE_TRANSACTION_DEAL_ADD)
   {
      if(!HistoryDealSelect(trans.deal))
         return;
      if((int)HistoryDealGetInteger(trans.deal, DEAL_MAGIC) != InpMagic)
         return;

      ulong positionId = (ulong)HistoryDealGetInteger(trans.deal, DEAL_POSITION_ID);
      double price = HistoryDealGetDouble(trans.deal, DEAL_PRICE);
      double volume = HistoryDealGetDouble(trans.deal, DEAL_VOLUME);
      long entry = HistoryDealGetInteger(trans.deal, DEAL_ENTRY);
      string side = (ENUM_DEAL_TYPE)HistoryDealGetInteger(trans.deal, DEAL_TYPE) == DEAL_TYPE_BUY ? "BUY" : "SELL";

      if(entry == DEAL_ENTRY_IN)
      {
         double sl = 0.0, tp = 0.0;
         if(PositionSelectByTicket(positionId))
         {
            sl = PositionGetDouble(POSITION_SL);
            tp = PositionGetDouble(POSITION_TP);
         }
         Broadcaster_Log("auto-detect entry #" + IntegerToString((long)positionId));
         Broadcaster_Entry(positionId, side, price, sl, tp, volume);
      }
      else if(entry == DEAL_ENTRY_OUT || entry == DEAL_ENTRY_INOUT)
      {
         Broadcaster_Log("auto-detect close #" + IntegerToString((long)positionId));
         Broadcaster_Close(positionId, price);
      }
      return;
   }

   // Stop-loss modification detection
   if(trans.type == TRADE_TRANSACTION_POSITION)
   {
      if(!PositionSelectByTicket(trans.position))
         return;
      if((int)PositionGetInteger(POSITION_MAGIC) != InpMagic)
         return;

      double newSl = PositionGetDouble(POSITION_SL);
      if(newSl <= 0.0)
         return;

      double entryPrice = PositionGetDouble(POSITION_PRICE_OPEN);
      double last = Broadcaster_LastTrail(trans.position);
      if(last > 0.0 && MathAbs(newSl - last) < InpMinTrailStep * _Point)
         return;

      if(MathAbs(newSl - entryPrice) < _Point / 2.0)
      {
         Broadcaster_Log("auto-detect breakeven #" + IntegerToString((long)trans.position));
         Broadcaster_Breakeven(trans.position, newSl);
      }
      else
      {
         Broadcaster_Log("auto-detect trail #" + IntegerToString((long)trans.position));
         Broadcaster_TrailSL(trans.position, newSl);
      }
   }
}

#endif // __GOLD_M1_SCALPER_BROADCASTER_MQH__
//+------------------------------------------------------------------+
