// The interfaces of Go's own library, one a line, each method with the types that it takes and gives (`shape` in facts.ts). A type that has all
// methods of one can be called through it by code that is not in the repo: `json.Unmarshal`, `sort.Sort`, `http.Client`. Made with go/types from
// Go 1.27. Those of which each method is in a smaller one too are left out. The last ones are how packages for YAML do what `encoding/json` does.
export const GO_INTERFACES = `
Accept >Conn,error; Addr >Addr; Close >error
Add *Int,*Int,*Int,*Int>*Int,*Int; Double *Int,*Int>*Int,*Int; IsOnCurve *Int,*Int>bool; Params >*CurveParams; ScalarBaseMult []byte>*Int,*Int; ScalarMult *Int,*Int,[]byte>*Int,*Int
Alignof Type>int64; Offsetsof []*Var>[]int64; Sizeof Type>int64
AppendBinary []byte>[]byte,error
AppendText []byte>[]byte,error
AppendUint16 []byte,uint16>[]byte; AppendUint32 []byte,uint32>[]byte; AppendUint64 []byte,uint64>[]byte; String >string
At int,int>Color; Bounds >Rectangle; ColorIndexAt int,int>uint8; ColorModel >Model
At int,int>Color; Bounds >Rectangle; ColorModel >Model
At int,int>Color; Bounds >Rectangle; ColorModel >Model; RGBA64At int,int>RGBA64
At int,int>Color; Bounds >Rectangle; ColorModel >Model; RGBA64At int,int>RGBA64; Set int,int,Color>; SetRGBA64 int,int,RGBA64>
At int,int>Color; Bounds >Rectangle; ColorModel >Model; Set int,int,Color>
Begin >Tx,error; Close >error; Prepare string>Stmt,error
BeginTx Context,TxOptions>Tx,error
BlockSize >int; Clone >Cloner,error; Reset >; Size >int; Sum []byte>[]byte; Write []byte>int,error
BlockSize >int; CryptBlocks []byte,[]byte>
BlockSize >int; Decrypt []byte,[]byte>; Encrypt []byte,[]byte>
BlockSize >int; Read []byte>int,error; Reset >; Write []byte>int,error
BlockSize >int; Reset >; Size >int; Sum []byte>[]byte; Sum32 >uint32; Write []byte>int,error
BlockSize >int; Reset >; Size >int; Sum []byte>[]byte; Sum64 >uint64; Write []byte>int,error
BlockSize >int; Reset >; Size >int; Sum []byte>[]byte; Write []byte>int,error
Bytes >[]byte; Encapsulate >[]byte,[]byte
CheckNamedValue *NamedValue>error
Close >error
Close >error; ColumnTypeDatabaseTypeName int>string; Columns >[]string; Next []Value>error
Close >error; ColumnTypeLength int>int64,bool; Columns >[]string; Next []Value>error
Close >error; ColumnTypeNullable int>bool,bool; Columns >[]string; Next []Value>error
Close >error; ColumnTypePrecisionScale int>int64,int64,bool; Columns >[]string; Next []Value>error
Close >error; ColumnTypeScanType int>Type; Columns >[]string; Next []Value>error
Close >error; Columns >[]string; HasNextResultSet >bool; Next []Value>error; NextResultSet >error
Close >error; Columns >[]string; Next []Value>error
Close >error; Columns >[]string; Next []Value>error; NextRow >error; ScanColumn ScanContext,int,any>error
Close >error; Exec []Value>Result,error; NumInput >int; Query []Value>Rows,error
Close >error; LocalAddr >Addr; Read []byte>int,error; RemoteAddr >Addr; SetDeadline Time>error; SetReadDeadline Time>error; SetWriteDeadline Time>error; Write []byte>int,error
Close >error; LocalAddr >Addr; ReadFrom []byte>int,Addr,error; SetDeadline Time>error; SetReadDeadline Time>error; SetWriteDeadline Time>error; WriteTo []byte,Addr>int,error
Close >error; Read []byte>int,error; ReadDir int>[]DirEntry,error; Stat >FileInfo,error
Close >error; Read []byte>int,error; Readdir int>[]FileInfo,error; Seek int64,int>int64,error; Stat >FileInfo,error
Close >error; Read []byte>int,error; Stat >FileInfo,error
Close >error; ReadRequestBody any>error; ReadRequestHeader *Request>error; WriteResponse *Response,any>error
Close >error; ReadResponseBody any>error; ReadResponseHeader *Response>error; WriteRequest *Request,any>error
CloseNotify ><-chanbool
ColumnConverter int>ValueConverter
Commit >error; Rollback >error
Common >*CommonType; Size >int64; String >string
Connect Context>Conn,error; Driver >Driver
Convert Color>Color
ConvertValue any>Value,error
Cookies *URL>[]*Cookie; SetCookies *URL,[]*Cookie>
Curve >Curve; ECDH *PublicKey>[]byte,error; PublicKey >*PublicKey
Deadline >Time,bool; Done ><-chanstruct{}; Err >error; Value any>any
Decapsulate []byte>[]byte,error; Encapsulator >Encapsulator
Decrypt Reader,[]byte,DecrypterOpts>[]byte,error; Public >PublicKey
Draw Image,Rectangle,Image,Point>
ElemBits >int; Name_ >string
Enabled Context,Level>bool; Handle Context,Record>error; WithAttrs []Attr>Handler; WithGroup string>Handler
End >Pos; Pos >Pos
Error >string
Error >string; RuntimeError >
Error >string; Temporary >bool; Timeout >bool
Exec string,[]Value>Result,error
ExecContext Context,[]NamedValue>Result,error
ExecContext Context,string,[]NamedValue>Result,error
Flag int>bool; Precision >int,bool; Width >int,bool; Write []byte>int,error
Flush >
Format State,rune>
Generate *Rand,int>Value
Get >*EncoderBuffer; Put *EncoderBuffer>
Get >[]byte; Put []byte>
Get >any; Set string>error; String >string
Get string>*ClientSessionState,bool; Put string,*ClientSessionState>
Glob string>[]string,error; Open string>File,error
Gname >string,error; IsDir >bool; ModTime >Time; Mode >FileMode; Name >string; Size >int64; Sys >any; Uname >string,error
GoString >string
GobDecode []byte>error
GobEncode >[]byte,error
HashFunc >Hash
Header >Header; Write []byte>int,error; WriteHeader int>
Hijack >Conn,*ReadWriter,error
Import string>*Package,error
Import string>*Package,error; ImportFrom string,string,ImportMode>*Package,error
Info >FileInfo,error; IsDir >bool; Name >string; Type >FileMode
Int63 >int64; Seed int64>
IsDir >bool; ModTime >Time; Mode >FileMode; Name >string; Size >int64; Sys >any
IsValid >bool
JSONOptions NotForPublicUse>
LastInsertId >int64,error; RowsAffected >int64,error
Len >int; Less int,int>bool; Pop >any; Push any>; Swap int,int>
Len >int; Less int,int>bool; Swap int,int>
Level >Level
Lock >; Unlock >
LogValue >Value
Lstat string>FileInfo,error; Open string>File,error; ReadLink string>string,error
MarshalBinary >[]byte,error
MarshalJSON >[]byte,error
MarshalJSONTo *Encoder>error
MarshalText >[]byte,error
MarshalXML *Encoder,StartElement>error
MarshalXMLAttr Name>Attr,error
Network >string; String >string
Next []byte,bool>[]byte,error; Start *ServerInfo>string,[]byte,error
NonceSize >int; Open []byte,[]byte,[]byte,[]byte>[]byte,error; Overhead >int; Seal []byte,[]byte,[]byte,[]byte>[]byte
Open string>Conn,error
Open string>File,error
Open string>File,error; ReadDir string>[]DirEntry,error
Open string>File,error; ReadFile string>[]byte,error
Open string>File,error; Stat string>FileInfo,error
Open string>File,error; Sub string>FS,error
OpenConnector string>Connector,error
Ping Context>error
PrepareContext Context,string>Stmt,error
Public >PublicKey; Sign Reader,[]byte,SignerOpts>[]byte,error
Public >PublicKey; Sign Reader,[]byte,SignerOpts>[]byte,error; SignMessage Reader,[]byte,SignerOpts>[]byte,error
PublicSuffix string>string; String >string
Push string,*PushOptions>error
PutUint16 []byte,uint16>; PutUint32 []byte,uint32>; PutUint64 []byte,uint64>; String >string; Uint16 []byte>uint16; Uint32 []byte>uint32; Uint64 []byte>uint64
Quantize Palette,Image>Palette
Query string,[]Value>Rows,error
QueryContext Context,[]NamedValue>Rows,error
QueryContext Context,string,[]NamedValue>Rows,error
RGBA >uint32,uint32,uint32,uint32
Raw >[]byte
Read []byte>int,error
Read []byte>int,error; ReadRune >rune,int,error; SkipSpace >; Token bool,func>[]byte,error; UnreadRune >error; Width >int,bool
ReadAt []byte,int64>int,error
ReadByte >byte,error
ReadByte >byte,error; UnreadByte >error
ReadFrom Reader>int64,error
ReadRune >rune,int,error
ReadRune >rune,int,error; UnreadRune >error
Reset Reader,[]byte>error
ResetSession Context>error
RoundTrip *Request>*Response,error
Scan ScanState,rune>error
Scan any>error
Seek int64,int>int64,error
ServeHTTP ResponseWriter,*Request>
Set string>error; String >string
Signal >; String >string
String >string
String >string; Underlying >Type
Token >Token,error
Uint64 >uint64
UnmarshalBinary []byte>error
UnmarshalJSON []byte>error
UnmarshalJSONFrom *Decoder>error
UnmarshalText []byte>error
UnmarshalXML *Decoder,StartElement>error
UnmarshalXMLAttr Attr>error
Value >Value,error
Visit Node>Visitor
Write []byte>int,error
WriteAt []byte,int64>int,error
WriteByte byte>error
WriteString string>int,error
WriteTo Writer>int64,error
XORKeyStream []byte,[]byte>
MarshalYAML >any,error
UnmarshalYAML *Node>error
UnmarshalYAML []byte>error
UnmarshalYAML func>error
`
