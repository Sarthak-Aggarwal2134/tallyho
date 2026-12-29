// Words by which something is known to be called from outside of the repo. Whatever has none of them "could be called": nobody can say.

/** Of a class over one from outside: what the own classes of Python, Node, the browser and Java call in those that are built on them. */
export const CALLED_DOWN =
  /^(?:run|handle|setup|finish|emit|format|filter|default|call|do_\w+|handle_\w+|(?:generic_)?visit(?:_\w+)?|(?:async)?(?:setUp|tearDown)(?:Class)?|test\w*|connection_(?:made|lost)|(?:data|eof|datagram)_received|_(?:read|write|writev|transform|flush|final|destroy|construct)|(?:connected|disconnected|adopted|attributeChanged)Callback|handleEvent|equals|hashCode|compareTo|toString)$/

/** A mark that hands over what stands below it: `@app.route`, `@bot.command`, `@fixture`, `@GetMapping`. Others only put something around it: `@retry`, `@Transactional`. */
export const HANDS_OVER =
  /^(?:route|get|post|put|patch|delete|head|options|websocket|command|group|callback|\w*task|job|main|tool|resource|prompt|on|on_\w+|event|listens?(?:_for)?|receiver|subscribe[rd]?|consumer|register\w*|hook\w*|fixture|fact|theory|scheduled|provides|postconstruct|predestroy|http(?:get|post|put|patch|delete)|(?:before|after|teardown)\w*|\w*(?:mapping|listener|handler|test|bean))$/i
